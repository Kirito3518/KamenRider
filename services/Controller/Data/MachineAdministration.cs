using KamanRaider.Contracts;
using Microsoft.Data.Sqlite;
namespace KamanRaider.Controller.Data;
public sealed partial class ControllerDatabase {
 public MachineDto ApproveVerified(string id,string actor,string fingerprint){lock(gate){var m=List().SingleOrDefault(x=>x.MachineId==id)??throw new KeyNotFoundException();if(m.ApprovalStatus!="pending"||m.PublicKeyFingerprint!=fingerprint)throw new InvalidOperationException("Identity confirmation required");if(string.IsNullOrWhiteSpace(m.DisplayName)||m.HourlyPriceMinorUnits<=0||m.HourlyPriceMinorUnits%100!=0)throw new ArgumentException("Name and a positive whole-baht price required before approval");return Approve(id,actor);}}
 public object RejectPending(string id,string fingerprint){lock(gate){using var tx=connection.BeginTransaction();var m=List(tx).SingleOrDefault(x=>x.MachineId==id)??throw new KeyNotFoundException();if(m.ApprovalStatus!="pending"||m.PublicKeyFingerprint!=fingerprint)throw new InvalidOperationException("Pending identity required");if(m.AgentUpdateOperationId is not null)throw new InvalidOperationException("Machine maintenance history must be retained");using var cmd=Command("DELETE FROM machine_heartbeats WHERE machine_id=$id; DELETE FROM machine_boots WHERE machine_id=$id; DELETE FROM boot_reconciliation_challenges WHERE machine_id=$id; DELETE FROM agent_signed_request_nonces WHERE machine_id=$id; DELETE FROM agent_signed_request_scopes WHERE machine_id=$id; DELETE FROM machines WHERE machine_id=$id AND approval_status='pending'",("$id",id));cmd.Transaction=tx;cmd.ExecuteNonQuery();tx.Commit();return new {status="rejected"};}}
 /// <summary>
 /// Removes an approved machine from service without deleting its row: every historical lease,
 /// command, audit and payment foreign key stays valid, listings hide the machine, and the Agent
 /// is refused until an administrator restores it or re-enrolls it with a fresh install ticket.
 /// Allowed only while the machine is offline, has no held/preparing/active/ending lease, no
 /// pending command and no held maintenance/update work.
 /// </summary>
 public object DeleteMachine(string id,string actor,long expectedRevision){
  Identifier(id);if(string.IsNullOrWhiteSpace(actor))throw new ArgumentException("Authenticated actor required");
  lock(gate){
   using var tx=connection.BeginTransaction();EnsureNotRestoreQuarantined(tx);var now=clock.GetUtcNow();var nowMs=now.ToUnixTimeMilliseconds();
   var m=List(tx).SingleOrDefault(x=>x.MachineId==id)??throw new KeyNotFoundException();
   if(m.ApprovalStatus!="approved")throw new InvalidOperationException("Only approved machines can be deleted; reject pending machines instead");
   if(m.ConfigRevision!=expectedRevision)throw new InvalidOperationException("Machine revision conflict");
   if(IsAgentOnlineForDeletion(m.LastSeenAt,now))throw new InvalidOperationException("Machine is online; power it off and wait for the heartbeat to expire before deleting");
   // An "ending" lease with no allocation hold and no pending command is already finished from the
   // renter's point of view (its history row stays); only a held allocation or a live rental blocks.
   if(CountMachineRows(tx,"SELECT COUNT(*) FROM leases WHERE machine_id=$id AND (allocation_held=1 OR state IN ('preparing','active'))",id)!=0)throw new InvalidOperationException("Machine has a held or active lease");
   if(CountMachineRows(tx,"SELECT COUNT(*) FROM command_outbox WHERE machine_id=$id AND status='pending'",id)!=0)throw new InvalidOperationException("Machine has a pending command");
   if(CountMachineRows(tx,"SELECT COUNT(*) FROM agent_maintenance_chains WHERE machine_id=$id AND held=1",id)!=0)throw new InvalidOperationException("Machine maintenance is active");
   if(CountMachineRows(tx,"SELECT COUNT(*) FROM agent_update_operations WHERE machine_id=$id AND status NOT IN ('completed','rolledBack','expired','superseded')",id)!=0)throw new InvalidOperationException("An Agent update is active");
   using(var update=LeaseCommand(tx,"UPDATE machines SET deleted_at_unix_ms=$now,deleted_by=$actor,revision=revision+1 WHERE machine_id=$id AND revision=$revision AND deleted_at_unix_ms IS NULL",("$now",nowMs),("$actor",actor),("$id",id),("$revision",expectedRevision))){
    if(update.ExecuteNonQuery()!=1)throw new InvalidOperationException("Machine revision conflict");
   }
   ExecuteLease(tx,"INSERT INTO machine_deletion_audit(machine_id,action,actor_id,occurred_at_unix_ms) VALUES($id,'delete',$actor,$now)",("$id",id),("$actor",actor),("$now",nowMs));
   tx.Commit();return new {status="deleted"};
  }
 }

 /// <summary>Brings a deleted machine back into service with its previous approval and settings.</summary>
 public object RestoreMachine(string id,string actor,long expectedRevision){
  Identifier(id);if(string.IsNullOrWhiteSpace(actor))throw new ArgumentException("Authenticated actor required");
  lock(gate){
   using var tx=connection.BeginTransaction();EnsureNotRestoreQuarantined(tx);var nowMs=clock.GetUtcNow().ToUnixTimeMilliseconds();
   var m=List(tx,true).SingleOrDefault(x=>x.MachineId==id)??throw new KeyNotFoundException();
   if(m.ConfigRevision!=expectedRevision)throw new InvalidOperationException("Machine revision conflict");
   using(var update=LeaseCommand(tx,"UPDATE machines SET deleted_at_unix_ms=NULL,deleted_by=NULL,revision=revision+1 WHERE machine_id=$id AND revision=$revision AND deleted_at_unix_ms IS NOT NULL",("$id",id),("$revision",expectedRevision))){
    if(update.ExecuteNonQuery()!=1)throw new InvalidOperationException("Machine revision conflict");
   }
   ExecuteLease(tx,"INSERT INTO machine_deletion_audit(machine_id,action,actor_id,occurred_at_unix_ms) VALUES($id,'restore',$actor,$now)",("$id",id),("$actor",actor),("$now",nowMs));
   tx.Commit();return new {status="restored"};
  }
 }

 private static bool IsAgentOnlineForDeletion(DateTimeOffset? lastSeen,DateTimeOffset now)=>
  lastSeen is {} seen&&(seen>now||now-seen<=TimeSpan.FromSeconds(20));

 private long CountMachineRows(SqliteTransaction tx,string sql,string machineId){
  using var cmd=LeaseCommand(tx,sql,("$id",machineId));
  return (long)cmd.ExecuteScalar()!;
 }
}