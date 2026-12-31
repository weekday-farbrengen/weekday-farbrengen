import sqlite3
from pathlib import Path

root = Path(__file__).resolve().parents[1]
db = sqlite3.connect(":memory:")
db.execute("PRAGMA foreign_keys=ON")
db.executescript((root / "migrations/0013_hosted_media_accounts.sql").read_text())
db.executescript((root / "migrations/0014_hosted_media_uploads.sql").read_text())
db.executescript((root / "migrations/0015_media_storage_requests.sql").read_text())
db.executescript((root / "migrations/0031_media_multipart_uploads.sql").read_text())
db.executescript((root / "migrations/0032_media_upload_part_checksums.sql").read_text())
db.executescript((root / "migrations/0034_media_upload_cancellation.sql").read_text())
db.executescript((root / "migrations/0035_public_media_view_counts.sql").read_text())
db.executescript((root / "migrations/0036_youtube_publishing.sql").read_text())

now = "2026-12-20T12:00:00.000Z"
db.execute(
    "INSERT INTO media_accounts(id,email_normalized,created_at,updated_at) VALUES(?,?,?,?)",
    ("acct_a", "a@example.com", now, now),
)
db.execute(
    "INSERT INTO media_accounts(id,email_normalized,created_at,updated_at) VALUES(?,?,?,?)",
    ("acct_b", "b@example.com", now, now),
)

# Upgrade legacy 2 GiB capacity records to the intended decimal 2 GB.
db.execute(
    "INSERT INTO media_storage_grants(id,account_id,bytes,reason,granted_by,granted_at) VALUES(?,?,?,?,?,?)",
    ("legacy_grant", "acct_b", 2147483648, "Legacy 2 GiB grant", "admin", now),
)
db.execute(
    "INSERT INTO media_storage_grants(id,account_id,bytes,reason,granted_by,granted_at,revoked_at,revoked_by) VALUES(?,?,?,?,?,?,?,?)",
    ("legacy_revoked_grant", "acct_b", 2147483648, "Grant revoked after subscription creation", "admin", now, "2027-01-01T12:00:00.000Z", "admin"),
)
db.execute(
    """INSERT INTO media_storage_requests
       (id,account_id,requested_bytes,reason,status,created_at,reviewed_at,reviewed_by)
       VALUES(?,?,?,?,?,?,?,?)""",
    ("legacy_request", "acct_b", 2147483648, "Legacy 2 GiB request", "approved", now, now, "admin"),
)
db.executescript((root / "migrations/0037_decimal_storage_gigabytes.sql").read_text())
db.executescript((root / "migrations/0038_hosted_storage_subscriptions.sql").read_text())
db.executescript((root / "migrations/0039_admin_financial_cost_guard.sql").read_text())
db.executescript((root / "migrations/0040_admin_cost_entry_audit.sql").read_text())
db.executescript((root / "migrations/0041_hosted_storage_invoice_event_order.sql").read_text())
db.executescript((root / "migrations/0042_hosted_storage_financial_receipts.sql").read_text())
# Legacy paid subscriptions retain their grant approval boundary.
db.execute(
    """INSERT INTO media_storage_subscriptions
       (id,account_id,stripe_price_id,storage_blocks,allocated_bytes,unit_amount_cents,status,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?)""",
    ("storage_sub_legacy", "acct_b", "price_test", 3, 6000000000, 228, "active", now, now),
)
db.executescript((root / "migrations/0050_hosted_storage_grant_allocation_snapshot.sql").read_text())
assert db.execute(
    "SELECT grant_snapshot_at FROM media_storage_subscriptions WHERE id='storage_sub_legacy'"
).fetchone()[0] == now

# Hosted-storage invoice payment state only advances by Stripe event creation time.
db.execute(
    """INSERT INTO media_storage_subscriptions
       (id,account_id,stripe_price_id,storage_blocks,allocated_bytes,unit_amount_cents,grant_snapshot_at,status,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?)""",
    ("storage_sub_a", "acct_a", "price_test", 1, 2000000000, 76, now, "active", now, now),
)
assert db.execute(
    "SELECT last_payment_event_created,grant_snapshot_at,pending_grant_snapshot_at " +
    "FROM media_storage_subscriptions WHERE id='storage_sub_a'"
).fetchone() == (None, now, None)
advanced = db.execute(
    """UPDATE media_storage_subscriptions SET last_payment_event_created=?
       WHERE id=? AND (last_payment_event_created IS NULL OR last_payment_event_created<=?)""",
    (1800000100, "storage_sub_a", 1800000100),
)
assert advanced.rowcount == 1
stale = db.execute(
    """UPDATE media_storage_subscriptions SET last_payment_event_created=?
       WHERE id=? AND (last_payment_event_created IS NULL OR last_payment_event_created<=?)""",
    (1800000099, "storage_sub_a", 1800000099),
)
assert stale.rowcount == 0
assert db.execute(
    "SELECT last_payment_event_created FROM media_storage_subscriptions WHERE id='storage_sub_a'"
).fetchone()[0] == 1800000100

# Actual hosted-storage receipts and refund records are idempotent by invoice/refund ID.
db.execute(
    """INSERT INTO media_storage_receipts
       (stripe_invoice_id,account_id,payment_intent_id,amount_paid_cents,currency,paid_at,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?)""",
    ("in_storage_1", "acct_a", "pi_storage_1", 76, "usd", now, now, now),
)
db.execute(
    """INSERT INTO media_storage_refunds
       (stripe_refund_id,stripe_invoice_id,amount_cents,currency,status,refund_created_at,status_updated_at,last_event_created)
       VALUES(?,?,?,?,?,?,?,?)""",
    ("re_storage_1", "in_storage_1", 20, "usd", "succeeded", now, now, 1800000101),
)
assert db.execute(
    "SELECT amount_paid_cents FROM media_storage_receipts WHERE stripe_invoice_id='in_storage_1'"