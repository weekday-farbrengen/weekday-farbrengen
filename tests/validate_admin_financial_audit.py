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
