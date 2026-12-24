import sqlite3
import json
from pathlib import Path

db = sqlite3.connect(":memory:")
db.executescript(Path("migrations/0039_admin_financial_cost_guard.sql").read_text(encoding="utf-8"))
db.executescript(Path("migrations/0040_admin_cost_entry_audit.sql").read_text(encoding="utf-8"))
assert db.execute("SELECT COUNT(*) FROM admin_cost_guard_settings").fetchone()[0] == 10

try:
    db.execute(
        "INSERT INTO admin_cost_entries(id,period_month,category,vendor,description,amount_cents,entry_kind,created_at) "
        "VALUES(?,?,?,?,?,?,?,?)",
        ("bad-entry", "2026-12", "unknown", "Vendor", "Invalid category", 500, "expense", "2026-12-23T00:00:00.000Z")
    )
    raise AssertionError("Invalid financial categories must be rejected")
except sqlite3.IntegrityError:
    pass

db.execute(
    "INSERT INTO admin_cost_entries(id,period_month,category,vendor,description,amount_cents,entry_kind,evidence_ref,created_at) "
    "VALUES(?,?,?,?,?,?,?,?,?)",
    ("entry-1", "2026-12", "workers", "Cloudflare", "Actual invoice", 500, "expense", "INV-123", "2026-12-23T00:00:00.000Z")
)
created = db.execute("SELECT action,old_snapshot_json,new_snapshot_json FROM admin_cost_entry_audit WHERE entry_id='entry-1'").fetchone()
assert created[0] == "created" and created[1] is None
assert json.loads(created[2])["amount_cents"] == 500

db.execute("UPDATE admin_cost_entries SET amount_cents=700 WHERE id='entry-1'")
updated = db.execute("SELECT action,old_snapshot_json,new_snapshot_json FROM admin_cost_entry_audit WHERE entry_id='entry-1' AND action='updated'").fetchone()
assert updated[0] == "updated"
assert json.loads(updated[1])["amount_cents"] == 500
assert json.loads(updated[2])["amount_cents"] == 700

db.execute("DELETE FROM admin_cost_entries WHERE id='entry-1'")
deleted = db.execute("SELECT action,old_snapshot_json,new_snapshot_json FROM admin_cost_entry_audit WHERE entry_id='entry-1' AND action='deleted'").fetchone()
assert deleted[0] == "deleted" and deleted[2] is None
assert json.loads(deleted[1])["amount_cents"] == 700
assert db.execute("SELECT COUNT(*) FROM admin_cost_entries WHERE id='entry-1'").fetchone()[0] == 0
assert db.execute("SELECT COUNT(*) FROM admin_cost_entry_audit WHERE entry_id='entry-1'").fetchone()[0] == 3


# Admin refund review records are durable, deduplicated across webhook/admin
# ledgers, and reserve the original payment balance while pending.
refund_db = sqlite3.connect(":memory:")
refund_db.executescript("""
CREATE TABLE live_broadcasts(id TEXT PRIMARY KEY, account_id TEXT NOT NULL);
CREATE TABLE live_broadcast_refunds(
  stripe_refund_id TEXT PRIMARY KEY, broadcast_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL, status TEXT NOT NULL, payment_reference TEXT NOT NULL,
  provider_succeeded_at TEXT, updated_at TEXT NOT NULL
);
CREATE TABLE media_storage_receipts(
  stripe_invoice_id TEXT PRIMARY KEY, account_id TEXT NOT NULL, payment_intent_id TEXT
);
CREATE TABLE media_storage_refunds(
  stripe_refund_id TEXT PRIMARY KEY, stripe_invoice_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL, status TEXT NOT NULL, currency TEXT NOT NULL,
  status_updated_at TEXT NOT NULL
);
""")
refund_db.executescript(Path("migrations/0044_admin_refund_review_records.sql").read_text(encoding="utf-8"))
refund_db.execute("INSERT INTO live_broadcasts(id,account_id) VALUES(?,?)", ("broadcast_1","acct_1"))
refund_db.execute(
    "INSERT INTO live_broadcast_refunds(stripe_refund_id,broadcast_id,amount_cents,status,payment_reference,provider_succeeded_at,updated_at) VALUES(?,?,?,?,?,?,?)",
    ("re_same","broadcast_1",500,"succeeded","pi_payment_123","2026-12-23T12:00:00Z","2026-12-23T12:00:00Z")
)
def insert_admin_refund(record_id, refund_id, amount, status):
    refund_db.execute(
        "INSERT INTO admin_refund_records(id,stripe_refund_id,idempotency_key,account_id,account_email_snapshot,payment_reference,payment_source,payment_source_id,original_amount_cents,amount_cents,currency,reason,reason_details,admin_actor,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?, 'usd',?,?,?, ?,?,?)",
        (record_id,refund_id,"key_"+record_id,"acct_1","owner@example.com","pi_payment_123","livestream_initial","broadcast_1",1000,amount,"unqualified_dispute","Reviewed evidence and dispute history.","admin",status,"2026-12-23T00:00:00Z","2026-12-23T00:00:00Z")
    )
# Same Stripe refund in the native webhook ledger and admin record is not
# treated as two refunds when reserving the remaining original payment.
insert_admin_refund("admin_same","re_same",500,"succeeded")
insert_admin_refund("admin_pending",None,1,"pending")
try:
    insert_admin_refund("admin_over",None,500,"pending")
    raise AssertionError("The database must prevent concurrent/admin refunds from exceeding the original payment.")
except sqlite3.IntegrityError as error:
    assert "Refund exceeds" in str(error)
assert refund_db.execute("SELECT COUNT(*) FROM admin_refund_records").fetchone()[0] == 2
