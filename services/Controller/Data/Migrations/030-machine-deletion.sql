-- Soft deletion (retire) for approved machines. A deleted machine keeps its row so every
-- historical lease, command, audit and payment foreign key stays valid; listings hide it and
-- the Agent is refused until an administrator restores it or re-enrolls it with a fresh ticket.
ALTER TABLE machines ADD COLUMN deleted_at_unix_ms INTEGER;
ALTER TABLE machines ADD COLUMN deleted_by TEXT;
CREATE TABLE IF NOT EXISTS machine_deletion_audit (
    id INTEGER PRIMARY KEY,
    machine_id TEXT NOT NULL REFERENCES machines(machine_id),
    action TEXT NOT NULL CHECK(action IN ('delete','restore')),
    actor_id TEXT NOT NULL,
    occurred_at_unix_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS machine_deletion_audit_machine ON machine_deletion_audit(machine_id, occurred_at_unix_ms);
PRAGMA user_version=30;
