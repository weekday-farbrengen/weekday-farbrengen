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
# Existing subscriptions retain the grant approval boundary included in their original allocation.
db.execute(
    """INSERT INTO media_storage_subscriptions
       (id,account_id,stripe_price_id,storage_blocks,allocated_bytes,unit_amount_cents,status,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?)""",
    ("storage_sub_legacy", "acct_b", "price_test", 3, 6000000000, 228, "active", now, now),
)
db.executescript((root / "migrations/0050_hosted_storage_grant_allocation_snapshot.sql").read_text())
db.executescript((root / "migrations/0052_hosted_storage_archive_delay_notice.sql").read_text())
assert "day90_delay_notice_at" in [row[1] for row in db.execute("PRAGMA table_info(media_archive_jobs)")]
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
).fetchone()[0] == 76
assert db.execute(
    "SELECT SUM(amount_cents) FROM media_storage_refunds WHERE status='succeeded' AND stripe_invoice_id='in_storage_1'"
).fetchone()[0] == 20
try:
    db.execute(
        """INSERT INTO media_storage_receipts
           (stripe_invoice_id,account_id,payment_intent_id,amount_paid_cents,currency,paid_at,created_at,updated_at)
           VALUES(?,?,?,?,?,?,?,?)""",
        ("in_storage_bad", "acct_a", "pi_storage_1", 76, "usd", now, now, now),
    )
    raise AssertionError("duplicate payment intent unexpectedly succeeded")
except sqlite3.IntegrityError:
    pass
assert db.execute("SELECT bytes FROM media_storage_grants WHERE id='legacy_grant'").fetchone()[0] == 2000000000
assert db.execute("SELECT requested_bytes FROM media_storage_requests WHERE id='legacy_request'").fetchone()[0] == 2000000000

# A user may have only one pending 2 GB storage request at a time.
db.execute(
    "INSERT INTO media_storage_requests(id,account_id,reason,created_at) VALUES(?,?,?,?)",
    ("request_a", "acct_a", "Several long recordings need additional space.", now),
)
try:
    db.execute(
        "INSERT INTO media_storage_requests(id,account_id,reason,created_at) VALUES(?,?,?,?)",
        ("request_a2", "acct_a", "Another request while the first is pending.", now),
    )
    raise AssertionError("duplicate pending storage request unexpectedly succeeded")
except sqlite3.IntegrityError:
    pass
assert db.execute("SELECT requested_bytes FROM media_storage_requests WHERE id='request_a'").fetchone()[0] == 2000000000
try:
    db.execute(
        "INSERT INTO media_storage_requests(id,account_id,requested_bytes,reason,created_at) VALUES(?,?,?,?,?)",
        ("request_bad", "acct_b", 1024, "Invalid non-2-GB increment.", now),
    )
    raise AssertionError("nonstandard storage increment unexpectedly succeeded")
except sqlite3.IntegrityError:
    pass

# An intent creates an uploading item and reserves bytes before credentials can be issued.
db.execute(
    """INSERT INTO media_items
       (id,account_id,object_key,display_name,content_type,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?)""",
    ("item_a", "acct_a", "private/opaque-object-key-001", "recording.mp4", "video/mp4", now, now),
)
db.execute(
    """INSERT INTO media_upload_reservations
       (id,account_id,media_item_id,idempotency_key,reserved_bytes,expires_at,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?)""",
    ("res_a", "acct_a", "item_a", "idempotency-key-0001", 1024, "2026-12-20T12:15:00.000Z", now, now),
)
db.execute(
    """INSERT INTO media_upload_parts
       (id,reservation_id,media_item_id,account_id,part_number,size_bytes,sha256,etag,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?)""",
    ("part_a", "res_a", "item_a", "acct_a", 1, 1024, "a" * 64, "e" * 32, now, now),
)
assert db.execute("SELECT COUNT(*) FROM media_upload_parts WHERE reservation_id='res_a'").fetchone()[0] == 1

reserved = db.execute(
    "SELECT SUM(reserved_bytes) FROM media_upload_reservations WHERE account_id=? AND status='active' AND expires_at>?",
    ("acct_a", now),
).fetchone()[0]
assert reserved == 1024

# A second uploading item lets the tests isolate idempotency and byte constraints.
db.execute(
    """INSERT INTO media_items
       (id,account_id,object_key,display_name,content_type,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?)""",
    ("item_b", "acct_a", "private/opaque-object-key-002", "recording-2.mp4", "video/mp4", now, now),
)

# A reservation cannot be attached to another account's item.
try:
    db.execute(
        """INSERT INTO media_upload_reservations
           (id,account_id,media_item_id,idempotency_key,reserved_bytes,expires_at,created_at,updated_at)
           VALUES(?,?,?,?,?,?,?,?)""",
        ("res_cross", "acct_b", "item_a", "idempotency-key-0002", 10, "2026-12-20T12:15:00.000Z", now, now),
    )
    raise AssertionError("cross-account reservation unexpectedly succeeded")
except sqlite3.IntegrityError:
    pass

# Idempotency is unique per account; reserved bytes must be a positive integer.
for sql, args in [
    ("""INSERT INTO media_upload_reservations
        (id,account_id,media_item_id,idempotency_key,reserved_bytes,expires_at,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?)""",
     ("res_dup", "acct_a", "item_b", "idempotency-key-0001", 10, "2026-12-20T12:15:00.000Z", now, now)),
    ("""INSERT INTO media_upload_reservations
        (id,account_id,media_item_id,idempotency_key,reserved_bytes,expires_at,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?)""",
     ("res_bad", "acct_a", "item_b", "idempotency-key-0003", 0, "2026-12-20T12:15:00.000Z", now, now)),
]:
    try:
        db.execute(sql, args)
        raise AssertionError("invalid reservation unexpectedly succeeded")
    except sqlite3.IntegrityError:
        pass

# Byte counters stay within JavaScript's exact-integer range.
try:
    db.execute(
        """INSERT INTO media_upload_reservations
           (id,account_id,media_item_id,idempotency_key,reserved_bytes,expires_at,created_at,updated_at)
           VALUES(?,?,?,?,?,?,?,?)""",
        ("res_unsafe", "acct_a", "item_b", "idempotency-key-0004", 9007199254740992, "2026-12-20T12:15:00.000Z", now, now),
    )
    raise AssertionError("unsafe integer reservation unexpectedly succeeded")
except sqlite3.IntegrityError:
    pass

# A file cannot become ready without verified size, checksum, and completion timestamp.
try:
    db.execute("UPDATE media_items SET status='ready' WHERE id='item_a'")
    raise AssertionError("unverified item unexpectedly became ready")
except sqlite3.IntegrityError:
    pass

# Public visibility is impossible until the item is ready.
try:
    db.execute("UPDATE media_items SET visibility='public' WHERE id='item_a'")
    raise AssertionError("uploading item unexpectedly became public")
except sqlite3.IntegrityError:
    pass

# Complete a verified object and release the reservation from active quota.
db.execute(
    """UPDATE media_items
       SET size_bytes=900,sha256=?,checksum_type='sha256-part-manifest-v1',status='ready',completed_at=?,updated_at=?
       WHERE id=?""",
    ("a" * 64, now, now, "item_a"),
)
db.execute(
    "UPDATE media_upload_reservations SET status='completed',completed_at=?,updated_at=? WHERE id=?",
    (now, now, "res_a"),
)
assert db.execute(
    "SELECT SUM(reserved_bytes) FROM media_upload_reservations WHERE account_id=? AND status='active' AND expires_at>?",
    ("acct_a", now),
).fetchone()[0] is None
assert db.execute("SELECT checksum_type FROM media_items WHERE id='item_a'").fetchone()[0] == "sha256-part-manifest-v1"
assert db.execute("SELECT checksum_type FROM media_items WHERE id='item_b'").fetchone()[0] == "sha256-full-file-v1"

# Public view counts are stored on the media item and deduplicated per opaque browser token.
assert db.execute("SELECT public_view_count FROM media_items WHERE id='item_a'").fetchone()[0] == 0
db.execute("UPDATE media_items SET visibility='public' WHERE id='item_a'")
db.execute(
    "INSERT INTO media_public_views(id,media_item_id,viewer_hash,created_at) VALUES(?,?,?,?)",
    ("view_1", "item_a", "b" * 64, now),
)
db.execute(
    "UPDATE media_items SET public_view_count=public_view_count+1 WHERE id=? AND changes()=1",
    ("item_a",),
)
db.execute(
    "INSERT OR IGNORE INTO media_public_views(id,media_item_id,viewer_hash,created_at) VALUES(?,?,?,?)",
    ("view_2", "item_a", "b" * 64, now),
)
db.execute(
    "UPDATE media_items SET public_view_count=public_view_count+1 WHERE id=? AND changes()=1",
    ("item_a",),
)
assert db.execute("SELECT public_view_count FROM media_items WHERE id='item_a'").fetchone()[0] == 1
assert db.execute("SELECT COUNT(*) FROM media_public_views WHERE media_item_id='item_a'").fetchone()[0] == 1


# YouTube publishing requires an explicit owner request and stores one playlist per account.
db.execute(
    "INSERT INTO youtube_user_playlists(account_id,playlist_id,title,created_at,updated_at) VALUES(?,?,?,?,?)",
    ("acct_a", None, "My Farbrengen Recordings", now, now),
)
db.execute(
    """INSERT INTO youtube_publications
       (id,account_id,media_item_id,status,title,description,playlist_title,consent_version,consented_at,requested_at,created_at,updated_at)
       VALUES(?,?,?,'pending_review',?,?,?,?,?,?,?,?)""",
    ("youtube_pub_a", "acct_a", "item_a", "Public farbrengen recording", "",
     "My Farbrengen Recordings", "2026-12-23-v2", now, now, now, now),
)
assert db.execute("SELECT status FROM youtube_publications WHERE id='youtube_pub_a'").fetchone()[0] == "pending_review"
try:
    db.execute(
        """INSERT INTO youtube_publications
           (id,account_id,media_item_id,status,title,description,playlist_title,consent_version,consented_at,requested_at,created_at,updated_at)
           VALUES(?,?,?,'published',?,?,?,?,?,?,?,?)""",
        ("youtube_pub_dup", "acct_a", "item_a", "Duplicate", "", "My Farbrengen Recordings",
         "2026-12-23-v2", now, now, now, now),
    )
    raise AssertionError("duplicate publication for one recording unexpectedly succeeded")
except sqlite3.IntegrityError:
    pass
try:
    db.execute(
        """INSERT INTO youtube_publications
           (id,account_id,media_item_id,status,title,description,playlist_title,consent_version,consented_at,requested_at,created_at,updated_at)
           VALUES(?,?,?,'unknown',?,?,?,?,?,?,?,?)""",
        ("youtube_pub_bad", "acct_a", "item_b", "Invalid status", "", "My Farbrengen Recordings",
         "2026-12-23-v2", now, now, now, now),
    )
    raise AssertionError("invalid YouTube publication status unexpectedly succeeded")
except sqlite3.IntegrityError:
    pass
db.execute(
    "INSERT INTO youtube_oauth_states(state_hash,expires_at,created_at) VALUES(?,?,?)",
    ("c" * 64, "2026-12-20T12:10:00.000Z", now),
)
assert db.execute("SELECT COUNT(*) FROM youtube_oauth_states").fetchone()[0] == 1
db.execute(
    "INSERT INTO youtube_worker_lock(id,lease_token,lease_until) VALUES('primary','lease','2026-12-20T12:05:00.000Z')"
)
assert db.execute("SELECT lease_token FROM youtube_worker_lock WHERE id='primary'").fetchone()[0] == "lease"

# A cancellation awaiting storage confirmation must continue reserving its bytes,
# even after the original upload TTL has elapsed.
db.execute(
    """INSERT INTO media_upload_reservations
       (id,account_id,media_item_id,idempotency_key,reserved_bytes,status,cancel_requested_at,expires_at,created_at,updated_at)
       VALUES(?,?,?,?,?,'active',?,?,?,?)""",
    ("res_canceling", "acct_a", "item_b", "canceling-key-0001", 100,
     "2026-12-19T11:59:00.000Z", "2026-12-19T12:00:00.000Z",
     "2026-12-19T11:00:00.000Z", now),
)
canceling_reserved = db.execute(
    "SELECT SUM(reserved_bytes) FROM media_upload_reservations WHERE account_id=? AND status='active' AND (expires_at>? OR cancel_requested_at IS NOT NULL)",
    ("acct_a", now),
).fetchone()[0]
assert canceling_reserved == 100

# Audit metadata must be a JSON object and records retain a minimal outcome.
db.execute(
    """INSERT INTO media_audit_log
       (id,account_id,actor_type,action,target_type,target_id,outcome,metadata_json,created_at)
       VALUES(?,?,?,?,?,?,?,?,?)""",
    ("audit_1", "acct_a", "account", "upload.completed", "media_item", "item_a", "success", '{"bytes":900}', now),
)
try:
    db.execute(
        """INSERT INTO media_audit_log
           (id,actor_type,action,target_type,outcome,metadata_json,created_at)
           VALUES(?,?,?,?,?,?,?)""",
        ("audit_bad", "system", "upload.failed", "media_item", "failure", "[]", now),
    )
    raise AssertionError("non-object audit metadata unexpectedly succeeded")
except sqlite3.IntegrityError:
    pass

# Deleting an account cascades private metadata and reservations.
db.execute("DELETE FROM media_accounts WHERE id='acct_a'")
for table in ("media_items", "media_upload_reservations", "media_upload_parts", "media_public_views", "youtube_user_playlists", "youtube_publications"):
    assert db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] == 0
assert db.execute("SELECT COUNT(*) FROM media_storage_receipts WHERE stripe_invoice_id='in_storage_1' AND account_id IS NULL").fetchone()[0] == 1
assert db.execute("SELECT COUNT(*) FROM media_storage_refunds WHERE stripe_refund_id='re_storage_1'").fetchone()[0] == 1

print("Hosted media upload schema checks passed.")