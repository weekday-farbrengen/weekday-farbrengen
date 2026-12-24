-- Preserve an audit snapshot whenever an actual financial ledger entry is created, changed, or deleted.
-- Audit snapshots intentionally have no foreign key to admin_cost_entries so deletes do not erase history.
CREATE TABLE admin_cost_entry_audit (
  audit_id TEXT PRIMARY KEY NOT NULL,
  entry_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('created','updated','deleted')),
  old_snapshot_json TEXT,
  new_snapshot_json TEXT,
  recorded_at TEXT NOT NULL
);
CREATE INDEX idx_admin_cost_entry_audit_entry ON admin_cost_entry_audit(entry_id, recorded_at);

CREATE TRIGGER trg_admin_cost_entries_audit_insert
AFTER INSERT ON admin_cost_entries
BEGIN
  INSERT INTO admin_cost_entry_audit(audit_id,entry_id,action,old_snapshot_json,new_snapshot_json,recorded_at)
  VALUES(lower(hex(randomblob(16))),NEW.id,'created',NULL,
    json_object('id',NEW.id,'period_month',NEW.period_month,'category',NEW.category,'vendor',NEW.vendor,
      'description',NEW.description,'amount_cents',NEW.amount_cents,'entry_kind',NEW.entry_kind,
      'evidence_ref',NEW.evidence_ref,'created_at',NEW.created_at),
    strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;

CREATE TRIGGER trg_admin_cost_entries_audit_update
AFTER UPDATE ON admin_cost_entries
BEGIN
  INSERT INTO admin_cost_entry_audit(audit_id,entry_id,action,old_snapshot_json,new_snapshot_json,recorded_at)
  VALUES(lower(hex(randomblob(16))),NEW.id,'updated',
    json_object('id',OLD.id,'period_month',OLD.period_month,'category',OLD.category,'vendor',OLD.vendor,
      'description',OLD.description,'amount_cents',OLD.amount_cents,'entry_kind',OLD.entry_kind,
      'evidence_ref',OLD.evidence_ref,'created_at',OLD.created_at),
    json_object('id',NEW.id,'period_month',NEW.period_month,'category',NEW.category,'vendor',NEW.vendor,
      'description',NEW.description,'amount_cents',NEW.amount_cents,'entry_kind',NEW.entry_kind,
      'evidence_ref',NEW.evidence_ref,'created_at',NEW.created_at),
    strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;

CREATE TRIGGER trg_admin_cost_entries_audit_delete
AFTER DELETE ON admin_cost_entries
BEGIN
  INSERT INTO admin_cost_entry_audit(audit_id,entry_id,action,old_snapshot_json,new_snapshot_json,recorded_at)
  VALUES(lower(hex(randomblob(16))),OLD.id,'deleted',
    json_object('id',OLD.id,'period_month',OLD.period_month,'category',OLD.category,'vendor',OLD.vendor,
      'description',OLD.description,'amount_cents',OLD.amount_cents,'entry_kind',OLD.entry_kind,
      'evidence_ref',OLD.evidence_ref,'created_at',OLD.created_at),
    NULL,
    strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;
