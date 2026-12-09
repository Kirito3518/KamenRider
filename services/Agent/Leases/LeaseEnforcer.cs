using System.Text.Json;
using KamanRaider.Contracts;
using KamanRaider.Agent.Power;
using KamanRaider.Agent.Sunshine;
namespace KamanRaider.Agent.Leases;
public interface IBootClock {string BootId {get;} long UptimeMilliseconds {get;}}
public sealed record LeaseMaintenanceSnapshot(
 bool IsKnown,
 LeaseSnapshot? Current,
 LeaseSnapshot? PendingInitial,
 string? Fault,
 MaintenanceFenceSnapshot Fence);

/// <summary>
/// Owns the local lease state and expiry deadline. Since the 0jay-style change there is no
/// firewall/service stream gate: the only stream control is Sunshine's own pairing, so ending
/// a lease clears paired clients instead of toggling a gate. Local expiry remains: a machine
/// that loses the Controller still cuts the stream and shuts down at its monotonic deadline.
/// </summary>
public sealed class LeaseEnforcer(LeaseStore store,TimeProvider time,IBootClock boot,IStreamCleanup? streamCleanup,IShutdown shutdown,IMaintenanceFenceReader maintenanceFence) {
 private readonly SemaphoreSlim commands=new(1,1);
 private readonly object state=new();
 private bool initialized;private bool requiresControllerTime;private bool controllerTimeObserved;private bool importSaved;private volatile bool confirmed;private int shutdownState;private int expiryCleanupInFlight;private long? recoveryDeadline;
 private LeaseSnapshot? current;private LeaseSnapshot? pendingInitial;private string? fault;private DateTimeOffset? serverTime;private long serverUptime;
 public LeaseSnapshot? Current=>Volatile.Read(ref current);
 public string? Fault=>Volatile.Read(ref fault);
 public string BootId=>boot.BootId;
 public async Task<LeaseMaintenanceSnapshot> GetMaintenanceSnapshotAsync(CancellationToken ct){
  await commands.WaitAsync(ct);try{
   await InitializeCoreAsync(ct);
   var fence=ReadMaintenanceFence();
   lock(state)return new(initialized&&fault is null&&fence.IsKnown,current,pendingInitial,fault,fence);
  }finally{commands.Release();}
 }
 public bool CanStream=>!IsMaintenanceFenceHeld()&&confirmed&&Fault is null&&Current is {} s&&s.BootId==boot.BootId&&boot.UptimeMilliseconds<s.DeadlineUptimeMilliseconds;
 private MaintenanceFenceSnapshot ReadMaintenanceFence(){try{return maintenanceFence.Read();}catch{return MaintenanceFenceSnapshot.UnknownHeld;}}
 private bool IsMaintenanceFenceHeld(){var snapshot=ReadMaintenanceFence();return !snapshot.IsKnown||snapshot.IsHeld;}
 public KamanRaider.Agent.Sunshine.PairingScope? CurrentPairingScope {get{if(IsMaintenanceFenceHeld())return null;lock(state){if(IsMaintenanceFenceHeld()||!confirmed||fault is not null||current is not{} s||s.BootId!=boot.BootId||boot.UptimeMilliseconds>=EnforcementDeadline(s))return null;return new(s.RentalId,s.Revision,s.BootId,s.ExpiresAtUtc,EnforcementDeadline(s));}}}
 public TimeSpan PairingCommandTimeRemaining(CommandEnvelope command){lock(state){if(!CanStream||Current is not {} s||command.Type!="PairPin"||command.RentalId!=s.RentalId||command.LeaseRevision!=s.Revision||command.BootId!=s.BootId)return TimeSpan.Zero;var until=command.ValidUntilUtc<s.ExpiresAtUtc?command.ValidUntilUtc:s.ExpiresAtUtc;var remaining=until-EffectiveNow();return remaining>TimeSpan.Zero?remaining:TimeSpan.Zero;}}
 /// <summary>Any lease-scoped command (pairing, Parsec login, ...) must match the exact current lease and boot.</summary>
 public bool IsCurrentLeaseCommand(CommandEnvelope command){lock(state){if(!CanStream||Current is not {} s)return false;return command.BootId==s.BootId&&command.RentalId==s.RentalId&&command.LeaseRevision==s.Revision&&command.ValidUntilUtc>EffectiveNow();}}
 public async Task<bool> CanPrepareMachineAsync(CommandEnvelope command,CancellationToken ct){await commands.WaitAsync(ct);try{await InitializeCoreAsync(ct);lock(state)return !IsMaintenanceFenceHeld()&&fault is null&&command.Type=="PrepareMachine"&&command.LeaseRevision>0&&!string.IsNullOrWhiteSpace(command.RentalId)&&command.BootId==boot.BootId&&command.ValidUntilUtc>EffectiveNow()&&current is null&&pendingInitial is null;}finally{commands.Release();}}
 public async Task InitializeAsync(CancellationToken ct){await commands.WaitAsync(ct);try{await InitializeCoreAsync(ct);}finally{commands.Release();}}
 private async Task InitializeCoreAsync(CancellationToken ct){if(initialized)return;
  try{
   // A previous process requested shutdown. Fast Startup/hibernate keeps the same Windows BootId,
   // so a lease file that survived that forced shutdown would otherwise be enforced again on the
   // next power-on and shut the machine down in a loop. Consume the marker and drop the stale lease.
   var shutdownPending=store.ConsumeShutdownIntent();
   if(shutdownPending){try{await store.ClearAsync(ct);}catch(Exception ex) when(ex is IOException or UnauthorizedAccessException){/* marker consumed; retry next start */}}
   var loaded=shutdownPending?null:await store.LoadAsync(ct);
   lock(state){current=loaded;requiresControllerTime=loaded is not null;recoveryDeadline=loaded?.RecoveryDeadlineUptimeMilliseconds;if(loaded is {} s&&(s.BootId!=boot.BootId||s.Revision<=0||s.DeadlineUptimeMilliseconds<=0||string.IsNullOrWhiteSpace(s.LastCommandId)))fault="ReconciliationRequired";initialized=true;}
  }catch(Exception ex) when(ex is IOException or JsonException or UnauthorizedAccessException){lock(state){fault="LeaseStorageFailed";initialized=true;}}
 }
 public Task ObserveControllerTimeAsync(DateTimeOffset observed,CancellationToken ct)=>ObserveControllerTimeAsync(observed,boot.UptimeMilliseconds,ct);
   public async Task ObserveControllerTimeAsync(DateTimeOffset observed,long requestStartedUptimeMilliseconds,CancellationToken ct){ct.ThrowIfCancellationRequested();LeaseSnapshot? shortened=null;
  lock(state){var nowUptime=boot.UptimeMilliseconds;if(requestStartedUptimeMilliseconds>nowUptime||requestStartedUptimeMilliseconds<0){fault="InvalidClockSample";confirmed=false;return;}var conservative=observed.AddMilliseconds(nowUptime-requestStartedUptimeMilliseconds);var now=EffectiveNow();serverTime=conservative>now?conservative:now;serverUptime=nowUptime;controllerTimeObserved=true;
   if(current is {} snapshot&&snapshot.BootId==boot.BootId){var remaining=snapshot.ExpiresAtUtc-serverTime.Value;var deadline=remaining<=TimeSpan.Zero?nowUptime:checked(nowUptime+(long)remaining.TotalMilliseconds);if(deadline<snapshot.DeadlineUptimeMilliseconds){shortened=snapshot with{DeadlineUptimeMilliseconds=deadline};current=shortened;confirmed=false;if(fault is null)fault="ClockPersistenceRequired";}}
  }
  if(shortened is null)return;
  await commands.WaitAsync(ct);try{
   lock(state){if(!ReferenceEquals(current,shortened))return;}
   try{await store.SaveAsync(shortened,ct);}catch(Exception ex) when(ex is IOException or UnauthorizedAccessException){lock(state){fault="LeaseStorageFailed";}return;}
   lock(state){if(ReferenceEquals(current,shortened)&&(fault=="ClockPersistenceRequired"||(fault=="ImportPending"&&importSaved)))fault=null;}
  }finally{commands.Release();}
 }
private DateTimeOffset EffectiveNow(){var now=time.GetUtcNow();if(serverTime is {} origin){var projected=origin.AddMilliseconds(boot.UptimeMilliseconds-serverUptime);if(projected>now)now=projected;}if(Current is {} s&&s.BootId==boot.BootId){var projected=s.ExpiresAtUtc.AddMilliseconds(boot.UptimeMilliseconds-s.DeadlineUptimeMilliseconds);if(projected>now)now=projected;}return now;}
 public async Task<bool> ClearReconciledLeaseAsync(string reconciledBootId,CancellationToken ct){await commands.WaitAsync(ct);try{
  await InitializeCoreAsync(ct);
  lock(state){if(string.IsNullOrWhiteSpace(reconciledBootId)||reconciledBootId!=boot.BootId)return false;confirmed=false;fault="ReconciliationPending";}
  lock(state){if(reconciledBootId!=boot.BootId)return false;if(current?.BootId==reconciledBootId||pendingInitial?.BootId==reconciledBootId){fault="ReconciliationRequired";return false;}}
  try{await store.ClearAsync(ct);}catch(Exception ex) when(ex is IOException or UnauthorizedAccessException){lock(state){fault="LeaseStorageFailed";}return false;}
  lock(state){if(reconciledBootId!=boot.BootId)return false;current=null;pendingInitial=null;fault=null;requiresControllerTime=false;controllerTimeObserved=false;importSaved=false;recoveryDeadline=null;serverTime=null;serverUptime=0;confirmed=false;shutdownState=0;initialized=true;return true;}
 }finally{commands.Release();}}
 public async Task<bool> ReconcileConfirmedLeaseAsync(ActiveLeaseConfirmation lease,DateTimeOffset controllerTime,long requestStartedUptime,CancellationToken ct){
  await ObserveControllerTimeAsync(controllerTime,requestStartedUptime,ct);
  await commands.WaitAsync(ct);try{
   await InitializeCoreAsync(ct);
   lock(state){
    if(fault is not null&&fault!="ReconciliationRequired")return false;
    if(lease.BootId!=boot.BootId||lease.LeaseRevision<=0||string.IsNullOrWhiteSpace(lease.RentalId)||lease.ExpiresAtUtc<=EffectiveNow())return false;
    if(current is {} snapshot&&snapshot.BootId==boot.BootId)
     return fault is null&&snapshot.RentalId==lease.RentalId&&snapshot.Revision==lease.LeaseRevision&&snapshot.ExpiresAtUtc==lease.ExpiresAtUtc&&boot.UptimeMilliseconds<EnforcementDeadline(snapshot);
   }
  }finally{commands.Release();}
  return await ImportReconciledLeaseAsync(lease,controllerTime,requestStartedUptime,ct);
 }
 public async Task<bool> ImportReconciledLeaseAsync(ActiveLeaseConfirmation lease,DateTimeOffset controllerTime,long requestStartedUptime,CancellationToken ct){await commands.WaitAsync(ct);try{
  await InitializeCoreAsync(ct);LeaseSnapshot next;
  lock(state){var now=boot.UptimeMilliseconds;var old=current;if(IsMaintenanceFenceHeld()||lease.BootId!=boot.BootId||lease.LeaseRevision<=0||string.IsNullOrWhiteSpace(lease.RentalId)||requestStartedUptime<0||requestStartedUptime>now)return false;
   if(old is null){if(fault is not null||pendingInitial is not null)return false;}
   else if(fault!="ReconciliationRequired"||old.BootId==boot.BootId||old.RecoveryDeadlineUptimeMilliseconds is not null||lease.RentalId!=old.RentalId||lease.LeaseRevision!=old.Revision||lease.ExpiresAtUtc!=old.ExpiresAtUtc)return false;
   var effective=controllerTime.AddMilliseconds(now-requestStartedUptime);var floor=EffectiveNow();if(floor>effective)effective=floor;if(lease.ExpiresAtUtc<=effective)return false;
   var commandId=old?.LastCommandId??("reconciled-"+Guid.NewGuid().ToString("N"));
   next=new(lease.RentalId,lease.LeaseRevision,lease.ExpiresAtUtc,lease.BootId,commandId,checked(now+(long)(lease.ExpiresAtUtc-effective).TotalMilliseconds));current=next;recoveryDeadline=null;fault="ImportPending";confirmed=false;importSaved=false;controllerTimeObserved=true;
  }
  if(IsMaintenanceFenceHeld())return false;
  try{await store.SaveAsync(next,ct);}catch(Exception ex) when(ex is IOException or UnauthorizedAccessException){lock(state){fault="LeaseStorageFailed";}return false;}
  lock(state){importSaved=true;if(IsMaintenanceFenceHeld()||!ReferenceEquals(current,next)||fault!="ImportPending"||boot.BootId!=next.BootId||boot.UptimeMilliseconds>=next.DeadlineUptimeMilliseconds)return false;fault=null;return true;}
 }finally{commands.Release();}}
 public async Task<CommandResult> EndLeaseAsync(CommandEnvelope command,CancellationToken ct){await commands.WaitAsync(ct);try{
  await InitializeCoreAsync(ct);var failed=new CommandResult(command.CommandId,"failed",command.LeaseRevision,"LeaseRejected");LeaseSnapshot? target;
  lock(state){
   if(IsMaintenanceFenceHeld()||fault is not null||command.Type!="EndLease"||command.BootId!=boot.BootId||string.IsNullOrWhiteSpace(command.RentalId)||command.LeaseRevision<=0||command.ValidUntilUtc<=EffectiveNow())return failed;
   if(current is not {} s||s.BootId!=boot.BootId||s.RentalId!=command.RentalId||s.Revision!=command.LeaseRevision||boot.UptimeMilliseconds>=EnforcementDeadline(s))return failed;
   target=s;confirmed=false;
  }
  // Lease-end lifecycle: cut the stream before the machine goes down. The only stream cut is
  // Sunshine's own unpair-all (plus the Parsec rental-end cleanup). Both are best effort - a failed
  // cleanup must not strand the lease or money, and shutdown still proceeds; boot cleanup retries it.
  await ClearStreamAccessAsync(ct);
  lock(state){if(!ReferenceEquals(current,target)||fault is not null||IsMaintenanceFenceHeld()||command.ValidUntilUtc<=EffectiveNow())return failed;}
  // Persist the shutdown intent and clear the local lease BEFORE requesting the forced shutdown:
  // shutdown /s /f /t 0 can kill this process mid-write, and Fast Startup/hibernate keeps the same
  // Windows BootId, so a surviving expired lease would shut the machine down on every power-on.
  var cleared=true;
  try{await store.MarkShutdownRequestedAsync(boot.BootId,ct);await store.ClearAsync(ct);}
  catch(Exception ex) when(ex is IOException or UnauthorizedAccessException){cleared=false;}
  lock(state){if(ReferenceEquals(current,target)&&boot.BootId==target.BootId){current=null;pendingInitial=null;fault=cleared?null:"LeaseStorageFailed";requiresControllerTime=false;controllerTimeObserved=false;importSaved=false;recoveryDeadline=null;serverTime=null;serverUptime=0;confirmed=false;shutdownState=0;initialized=true;}}
  // Power off only after the stream was cut and the lease file is gone. A failed shutdown request
  // must not leave the lease in a state where the Controller could hand the machine to a new renter.
  var shutdownAccepted=true;
  try{await shutdown.RequestImmediateShutdownAsync(ct);}
  catch(OperationCanceledException) when(ct.IsCancellationRequested){throw;}
  catch{shutdownAccepted=false;}
  return shutdownAccepted&&cleared
   ?new(command.CommandId,"applied",command.LeaseRevision)
   :new(command.CommandId,"failed",command.LeaseRevision,cleared?"ShutdownFailed":"LeaseStorageFailed");
 }finally{commands.Release();}}
 public async Task<CommandResult> ShutdownMachineAsync(CommandEnvelope command,CancellationToken ct){await commands.WaitAsync(ct);try{
  await InitializeCoreAsync(ct);var failed=new CommandResult(command.CommandId,"failed",command.LeaseRevision,"ShutdownRejected");
  if(IsMaintenanceFenceHeld()||command.Type!="ShutdownMachine"||command.BootId!=boot.BootId||!string.IsNullOrWhiteSpace(command.RentalId)||command.LeaseRevision!=0||command.ValidUntilUtc<=EffectiveNow())return failed;
  await ClearStreamAccessAsync(ct);
  // Clear the local lease and persist the shutdown intent before the forced power-off so a fast
  // startup resume cannot enforce the old lease again.
  try{await store.MarkShutdownRequestedAsync(boot.BootId,ct);await store.ClearAsync(ct);}
  catch(Exception ex) when(ex is IOException or UnauthorizedAccessException){return failed;}
  lock(state){current=null;pendingInitial=null;fault=null;requiresControllerTime=false;controllerTimeObserved=false;importSaved=false;recoveryDeadline=null;serverTime=null;serverUptime=0;confirmed=false;shutdownState=0;initialized=true;}
  try{await shutdown.RequestImmediateShutdownAsync(ct);return new(command.CommandId,"applied",command.LeaseRevision);}
  catch(OperationCanceledException) when(ct.IsCancellationRequested){throw;}
  catch{return failed;}
 }finally{commands.Release();}}
 public async Task<CommandResult> ApplyAsync(CommandEnvelope command,CancellationToken ct){await commands.WaitAsync(ct);LeaseSnapshot? initialCandidate=null;var initialMayBeDurable=false;try{
  await InitializeCoreAsync(ct);var failed=new CommandResult(command.CommandId,"failed",command.LeaseRevision,"LeaseRejected");LeaseSnapshot? previous;LeaseSnapshot next;
  lock(state){
   if(IsMaintenanceFenceHeld()||fault is not null||command.Type!="ApplyLease"||command.BootId!=boot.BootId||command.LeaseRevision<=0||string.IsNullOrWhiteSpace(command.RentalId)||command.ValidUntilUtc<=EffectiveNow())return failed;
   DateTimeOffset expires,starts;try{expires=command.Payload.GetProperty("expiresAtUtc").GetDateTimeOffset();starts=command.Payload.GetProperty("startsAtUtc").GetDateTimeOffset();}catch(Exception ex) when(ex is InvalidOperationException or KeyNotFoundException or FormatException){return failed;}
   if(expires<=EffectiveNow()||starts>expires)return failed;
   previous=current;
   if(previous is not null){if(previous.BootId!=boot.BootId||boot.UptimeMilliseconds>=EnforcementDeadline(previous))return failed;
    if(command.CommandId==previous.LastCommandId)return command.RentalId==previous.RentalId&&command.LeaseRevision==previous.Revision&&expires==previous.ExpiresAtUtc?new(command.CommandId,"applied",previous.Revision):failed;
    if(command.RentalId!=previous.RentalId||command.LeaseRevision!=previous.Revision+1)return failed;}
   confirmed=false;var deadline=checked(boot.UptimeMilliseconds+(long)(expires-EffectiveNow()).TotalMilliseconds);
   next=new(command.RentalId,command.LeaseRevision,expires,boot.BootId,command.CommandId,deadline,previous?.RecoveryDeadlineUptimeMilliseconds??previous?.DeadlineUptimeMilliseconds);
   if(previous is null)pendingInitial=initialCandidate=next;
  }
  lock(state){if(!CanCommit(previous,next,command))return failed;}
  try{await store.SaveAsync(next,ct);if(previous is null)initialMayBeDurable=true;}catch(Exception ex) when(ex is IOException or UnauthorizedAccessException){
   if(previous is null) {
    try {var saved=await store.LoadAsync(CancellationToken.None);initialMayBeDurable=saved==next;}
    catch(Exception){initialMayBeDurable=true;}
   }
   lock(state){fault="LeaseStorageFailed";}return failed;
  }
  // Neither disk nor the Controller owns the expiry path. Recheck after every await before publishing.
  lock(state){if(!CanCommit(previous,next,command))return failed;if(next.RecoveryDeadlineUptimeMilliseconds is {} guard)recoveryDeadline=recoveryDeadline is {} existing?Math.Min(existing,guard):guard;current=next;return new(command.CommandId,"applied",command.LeaseRevision);}
 }finally{lock(state){if(ReferenceEquals(pendingInitial,initialCandidate)&&(!initialMayBeDurable||ReferenceEquals(current,initialCandidate)))pendingInitial=null;}commands.Release();}}
 private bool CanCommit(LeaseSnapshot? previous,LeaseSnapshot next,CommandEnvelope command)=>!IsMaintenanceFenceHeld()&&fault is null&&ReferenceEquals(previous,current)&&boot.BootId==next.BootId&&boot.UptimeMilliseconds<next.DeadlineUptimeMilliseconds&&(previous is null||boot.UptimeMilliseconds<EnforcementDeadline(previous))&&command.ValidUntilUtc>EffectiveNow();
 public async Task ConfirmAsync(ActiveLeaseConfirmation? confirmation,CancellationToken ct){await commands.WaitAsync(ct);try{await InitializeCoreAsync(ct);LeaseSnapshot? candidate;
  lock(state){confirmed=false;candidate=CanConfirm(confirmation)?current:null;}
  if(candidate?.RecoveryDeadlineUptimeMilliseconds is not null){var finalized=candidate with{RecoveryDeadlineUptimeMilliseconds=null};try{
     await store.SaveIfAsync(finalized,publish=>{lock(state){if(!ReferenceEquals(current,candidate)||!Matches(confirmation))return false;publish();current=finalized;recoveryDeadline=null;return true;}},ct);
    }catch(Exception ex) when(ex is IOException or UnauthorizedAccessException){lock(state){fault="LeaseStorageFailed";}return;}}
  lock(state){candidate=CanConfirm(confirmation)?current:null;confirmed=candidate is not null&&Matches(confirmation);}
 }finally{commands.Release();}}
 private bool CanConfirm(ActiveLeaseConfirmation? confirmation)=>!IsMaintenanceFenceHeld()&&fault is null&&LeaseMatches(confirmation);
 private bool Matches(ActiveLeaseConfirmation? confirmation)=>!IsMaintenanceFenceHeld()&&fault is null&&LeaseMatches(confirmation);
 private bool LeaseMatches(ActiveLeaseConfirmation? confirmation)=>(!requiresControllerTime||controllerTimeObserved)&&current is {} s&&s.BootId==boot.BootId&&boot.UptimeMilliseconds<EnforcementDeadline(s)&&confirmation is {} c&&c.RentalId==s.RentalId&&c.BootId==s.BootId&&c.LeaseRevision==s.Revision&&c.ExpiresAtUtc==s.ExpiresAtUtc;
 public async Task EnforceAsync(CancellationToken ct){
  // No command semaphore or disk operation may delay known expiry.
  if(Current is null&&!initialized){if(!commands.Wait(0))return;try{await InitializeCoreAsync(ct);}finally{commands.Release();}}
  lock(state){if((current??pendingInitial) is not {} s||s.BootId!=boot.BootId||boot.UptimeMilliseconds<EnforcementDeadline(s))return;confirmed=false;fault="LeaseExpired";}
  // Cut the stream first (unpair-all) while the machine is still up; shutdown follows immediately
  // and does not wait for the cleanup to finish.
  if(Interlocked.CompareExchange(ref expiryCleanupInFlight,1,0)==0)_=ClearAfterExpiryAsync();
  if(Interlocked.CompareExchange(ref shutdownState,1,0)==0){
   // A local expiry powers the machine off. Persist the shutdown intent and drop the lease first so
   // a Fast Startup/hibernate resume (same BootId) cannot enforce the expired lease again.
   try{await store.MarkShutdownRequestedAsync(boot.BootId,ct);}catch(Exception ex) when(ex is IOException or UnauthorizedAccessException){}
   try{await store.ClearAsync(ct);lock(state){current=null;pendingInitial=null;}}catch(Exception ex) when(ex is IOException or UnauthorizedAccessException){}
   try{await shutdown.RequestImmediateShutdownAsync(ct);Volatile.Write(ref shutdownState,2);lock(state){fault="ShutdownRequested";}}catch(Exception ex) when(ex is not OperationCanceledException){Volatile.Write(ref shutdownState,0);lock(state){fault="ShutdownFailed";}}
  }
 }
 private long EnforcementDeadline(LeaseSnapshot snapshot)=>recoveryDeadline is {} guard?Math.Min(guard,snapshot.DeadlineUptimeMilliseconds):snapshot.DeadlineUptimeMilliseconds;
 private async Task ClearAfterExpiryAsync(){try{await ClearStreamAccessAsync(CancellationToken.None);}catch(Exception){lock(state){confirmed=false;}}finally{Volatile.Write(ref expiryCleanupInFlight,0);}}
 private async Task ClearStreamAccessAsync(CancellationToken ct){if(streamCleanup is null)return;
  try{using var timeout=CancellationTokenSource.CreateLinkedTokenSource(ct);timeout.CancelAfter(TimeSpan.FromSeconds(10));await streamCleanup.ClearAsync(timeout.Token);}
  catch(OperationCanceledException) when(ct.IsCancellationRequested){throw;}
  catch(Exception){/* Best effort: boot cleanup and shutdown retry this. */}
 }
}
