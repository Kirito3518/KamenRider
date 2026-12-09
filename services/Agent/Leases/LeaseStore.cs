using System.Text.Json;
namespace KamanRaider.Agent.Leases;
public record LeaseSnapshot(string RentalId,long Revision,DateTimeOffset ExpiresAtUtc,string BootId,string LastCommandId,long DeadlineUptimeMilliseconds,long? RecoveryDeadlineUptimeMilliseconds=null);
public class LeaseStore(string directory) {
 private string FilePath=>Path.Combine(directory,"lease.json");
 private string ShutdownIntentPath=>Path.Combine(directory,"shutdown-intent.json");
 public virtual Task SaveAsync(LeaseSnapshot snapshot,CancellationToken ct)=>SaveCoreAsync(snapshot,publish=>{publish();return true;},ct);
 public virtual Task<bool> SaveIfAsync(LeaseSnapshot snapshot,Func<Action,bool> commit,CancellationToken ct)=>SaveCoreAsync(snapshot,commit,ct);
 private async Task<bool> SaveCoreAsync(LeaseSnapshot snapshot,Func<Action,bool> commit,CancellationToken ct) {
  Directory.CreateDirectory(directory);var temp=Path.Combine(directory,Guid.NewGuid()+".tmp");var published=false;
  try {
   await using(var stream=new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None,4096,FileOptions.WriteThrough)){await JsonSerializer.SerializeAsync(stream,snapshot,cancellationToken:ct);await stream.FlushAsync(ct);stream.Flush(true);}
   var accepted=commit(()=>{if(published)throw new InvalidOperationException("Lease snapshot was already published.");File.Move(temp,FilePath,true);published=true;});
   if(accepted!=published)throw new InvalidOperationException("Lease snapshot commit callback returned an inconsistent result.");
   return accepted;
  }finally{if(File.Exists(temp))File.Delete(temp);}
 }
 /// <summary>
 /// Records that this process is about to power the machine off. The marker is written before the
 /// lease file is cleared so a forced shutdown that kills the process mid-clear cannot leave an
 /// expired lease behind; the next startup consumes the marker and clears that stale lease.
 /// </summary>
 public async Task MarkShutdownRequestedAsync(string bootId, CancellationToken ct) {
  Directory.CreateDirectory(directory);
  var temp = Path.Combine(directory, Guid.NewGuid() + ".tmp");
  try {
   await using (var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None, 4096, FileOptions.WriteThrough)) {
    await JsonSerializer.SerializeAsync(stream, new { bootId, requestedAtUtc = DateTimeOffset.UtcNow }, cancellationToken: ct);
    await stream.FlushAsync(ct);
    stream.Flush(true);
   }
   File.Move(temp, ShutdownIntentPath, true);
  } finally { if (File.Exists(temp)) File.Delete(temp); }
 }
 /// <summary>Returns true when a previous process requested shutdown; the marker is removed.</summary>
 public bool ConsumeShutdownIntent() {
  if (!File.Exists(ShutdownIntentPath)) return false;
  try { File.Delete(ShutdownIntentPath); } catch (IOException) { } catch (UnauthorizedAccessException) { }
  return true;
 }
 public virtual async Task ClearAsync(CancellationToken ct){
  Directory.CreateDirectory(directory);var temp=Path.Combine(directory,Guid.NewGuid()+".tmp");
  try {
   await using(var stream=new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None,4096,FileOptions.WriteThrough)){await JsonSerializer.SerializeAsync<LeaseSnapshot?>(stream,null,cancellationToken:ct);await stream.FlushAsync(ct);stream.Flush(true);}
   File.Move(temp,FilePath,true);
  }finally{if(File.Exists(temp))File.Delete(temp);}
 }
 public async Task<LeaseSnapshot?> LoadAsync(CancellationToken ct) {if(!File.Exists(FilePath))return null;await using var stream=File.OpenRead(FilePath);return await JsonSerializer.DeserializeAsync<LeaseSnapshot?>(stream,cancellationToken:ct);}
}
