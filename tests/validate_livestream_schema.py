import sqlite3
from pathlib import Path

root = Path(__file__).resolve().parents[1]
db = sqlite3.connect(":memory:")
db.execute("PRAGMA foreign_keys=ON")
for name in (
    "0013_hosted_media_accounts.sql",
    "0014_hosted_media_uploads.sql",
    "0015_media_storage_requests.sql",
):
    db.executescript((root / "migrations" / name).read_text())

# The circle table is owned by the core application schema, not the hosted-media
# migrations. A minimal compatible parent table lets this isolated test exercise
# the livestream migration's FK behavior without duplicating unrelated app DDL.
db.execute("CREATE TABLE circles (id TEXT PRIMARY KEY NOT NULL)")
db.execute("INSERT INTO circles(id) VALUES ('circle-a')")
db.executescript((root / "migrations/0016_live_broadcasts.sql").read_text())
db.executescript((root / "migrations/0017_livestream_stripe_payments.sql").read_text())
db.executescript((root / "migrations/0018_livestream_billing_customers.sql").read_text())
db.executescript((root / "migrations/0019_livestream_final_payment_action.sql").read_text())
db.executescript((root / "migrations/0020_livestream_provider_provisioning.sql").read_text())
db.executescript((root / "migrations/0021_livestream_provider_shutdown.sql").read_text())
db.executescript((root / "migrations/0022_livestream_independent_provider_shutdown.sql").read_text())
db.executescript((root / "migrations/0023_livestream_host_token_revocation.sql").read_text())
db.executescript((root / "migrations/0024_livestream_mux_disconnect_timing.sql").read_text())
db.executescript((root / "migrations/0025_livestream_email_outbox.sql").read_text())
db.executescript((root / "migrations/0026_livestream_refund_lifecycle.sql").read_text())
db.executescript((root / "migrations/0027_livestream_email_admin_alerts.sql").read_text())
db.executescript((root / "migrations/0028_livestream_scheduling.sql").read_text())
db.executescript((root / "migrations/0042_hosted_storage_financial_receipts.sql").read_text())
db.executescript((root / "migrations/0043_livestream_provider_financial_timestamps.sql").read_text())
db.executescript((root / "migrations/0044_admin_refund_review_records.sql").read_text())
db.executescript((root / "migrations/0045_media_account_issues.sql").read_text())
db.executescript((root / "migrations/0051_livestream_payment_reconciliation.sql").read_text())
# The focused livestream schema fixture does not otherwise need the full hosted-storage
# subscription schema; this parent table is sufficient to validate its event-order column.
db.execute("CREATE TABLE media_storage_subscriptions (id TEXT PRIMARY KEY NOT NULL)")
for name in (
    "0053_livestream_paid_extensions.sql",
    "0054_hosted_storage_subscription_event_order.sql",
    "0055_livestream_paid_through_duration.sql",
    "0056_livestream_extension_payment_ledger.sql",
):
    db.executescript((root / "migrations" / name).read_text())

now = "2026-12-21T12:00:00.000Z"
for account_id, email in (("acct-a", "a@example.com"), ("acct-b", "b@example.com")):
    db.execute(
        "INSERT INTO media_accounts(id,email_normalized,created_at,updated_at) VALUES(?,?,?,?)",
        (account_id, email, now, now),
    )

for item_id, account_id in (("item-a", "acct-a"), ("item-b", "acct-b")):
    db.execute(
        """INSERT INTO media_items
           (id,account_id,object_key,display_name,content_type,size_bytes,sha256,status,created_at,updated_at,completed_at)
           VALUES(?,?,?,?,?,1,?,'ready',?,?,?)""",
        (item_id, account_id, "private/object-key-" + item_id, "recording.mp4",
         "video/mp4", "a" * 64, now, now, now),
    )

def insert_broadcast(**overrides):
    row = {
        "id": "broadcast-a",
        "account_id": "acct-a",
        "circle_id": "circle-a",
        "visibility": "public",
        "recording_choice": "private",
        "status": "draft",
        "idempotency_key": "key-broadcast-a-1",
        "draft_expires_at": "2026-12-22T12:00:00.000Z",
        "max_duration_ms": 1_800_000,
        "maximum_charge_cents": 250,
        "billing_consent_version": "2026-12-21-v1",
        "billing_consent_at": now,
        "private_link_token_hash": None,
        "recording_media_item_id": "item-a",
        "created_at": now,
        "updated_at": now,
    }
    row.update(overrides)
    columns = ", ".join(row)
    placeholders = ", ".join("?" for _ in row)
    db.execute(
        f"INSERT INTO live_broadcasts ({columns}) VALUES ({placeholders})",
        tuple(row.values()),
    )

insert_broadcast()
assert db.execute(
    "SELECT account_id,recording_media_item_id FROM live_broadcasts WHERE id='broadcast-a'"
).fetchone() == ("acct-a", "item-a")
broadcast_columns = {row[1]: row for row in db.execute("PRAGMA table_info(live_broadcasts)")}
assert {"recording_import_status", "recording_import_attempts", "recording_import_lease_until", "recording_import_error_code", "initial_payment_status", "initial_payment_method_ref", "final_payment_status", "final_payment_attempted_at", "final_payment_cents", "final_payment_requires_action", "provider_provisioning_lease_until", "provider_provisioning_attempts", "provider_shutdown_status", "mux_shutdown_status", "realtimekit_shutdown_status", "realtimekit_host_revocation_status", "mux_last_connected_at", "mux_disconnected_at", "initial_payment_requires_action", "last_payment_reconciled_at", "paid_through_ms"} <= set(broadcast_columns)
assert db.execute("SELECT paid_through_ms FROM live_broadcasts WHERE id='broadcast-a'").fetchone() == (1_800_000,)
extension_columns = {row[1] for row in db.execute("PRAGMA table_info(live_broadcast_extensions)")}
assert {"payment_intent_id", "payment_succeeded_at", "status"} <= extension_columns
assert broadcast_columns["provider_shutdown_status"][4] == "'not_required'"
assert db.execute(
    "SELECT recording_import_status,recording_import_attempts FROM live_broadcasts WHERE id='broadcast-a'"
).fetchone() == ("not_required", 0)
assert db.execute(
    "SELECT realtimekit_host_revocation_status,initial_payment_requires_action,last_payment_reconciled_at " +
    "FROM live_broadcasts WHERE id='broadcast-a'"
).fetchone() == ("not_required", 0, None)

# Livestream storage reservations are account-bound and reconciled on completion.
db.execute(
    """INSERT INTO live_broadcast_storage_reservations
       (id,broadcast_id,account_id,reserved_bytes,status,expires_at,created_at,updated_at)
       VALUES('reservation-a','broadcast-a','acct-a',1000000,'active','2026-12-21T18:00:00.000Z',?,?)""",
    (now, now),
)
try:
    db.execute(
        """INSERT INTO live_broadcast_storage_reservations
           (id,broadcast_id,account_id,reserved_bytes,status,expires_at,created_at,updated_at)
           VALUES('reservation-cross-account','broadcast-a','acct-b',1000000,'active','2026-12-21T18:00:00.000Z',?,?)""",
        (now, now),
    )
    raise AssertionError("cross-account storage reservation unexpectedly accepted")
except sqlite3.IntegrityError:
    pass
try:
    db.execute(
        """UPDATE live_broadcast_storage_reservations
           SET status='completed',actual_bytes=1000001,completed_at=?,updated_at=?
           WHERE id='reservation-a'""",
        (now, now),
    )
    raise AssertionError("reservation completed above its reserved size")
except sqlite3.IntegrityError:
    pass
db.execute(
    """UPDATE live_broadcast_storage_reservations
       SET status='completed',actual_bytes=900000,completed_at=?,updated_at=?
       WHERE id='reservation-a'""",
    (now, now),
)
assert db.execute(
    "SELECT status,actual_bytes FROM live_broadcast_storage_reservations WHERE id='reservation-a'"
).fetchone() == ("completed", 900000)

# A private draft may be saved before a viewer token is issued; the token is
# required before it becomes ready for viewers.
insert_broadcast(
    id="broadcast-private-draft", idempotency_key="key-private-draft",
    visibility="private", circle_id=None, private_link_token_hash=None,
    recording_media_item_id=None,
)
insert_broadcast(
    id="broadcast-private", idempotency_key="key-private-live-ready",
    visibility="private", circle_id=None, private_link_token_hash="b" * 64,
    recording_media_item_id=None,
)
insert_broadcast(
    id="broadcast-private-expired", idempotency_key="key-private-expired",
    visibility="private", circle_id=None, status="expired",
    private_link_token_hash=None, recording_media_item_id=None,
)
insert_broadcast(
    id="broadcast-private-ready", idempotency_key="key-private-ready",
    visibility="private", circle_id=None, status="ready",
    private_link_token_hash="c" * 64, payment_provider="test-provider",
    initial_payment_ref="payment-ref-1", recording_media_item_id=None,
    realtimekit_meeting_id="rtk-meeting-1", realtimekit_host_participant_id="rtk-host-1",
    mux_live_stream_id="mux-live-1", mux_playback_id="mux-playback-1",
    mux_playback_policy="signed",
)
for overrides in (
    {"id": "public-without-circle", "circle_id": None},
    {"id": "private-ready-without-token", "visibility": "private", "circle_id": None, "status": "ready", "payment_provider": "test-provider", "initial_payment_ref": "payment-ref-2", "realtimekit_meeting_id": "rtk-missing-token", "realtimekit_host_participant_id": "rtk-host-missing-token", "mux_live_stream_id": "mux-missing-token", "mux_playback_id": "pb-missing-token", "mux_playback_policy": "signed"},
    {"id": "ready-without-payment", "status": "ready", "payment_provider": None, "initial_payment_ref": None, "realtimekit_meeting_id": "rtk-no-pay", "realtimekit_host_participant_id": "rtk-host-no-pay", "mux_live_stream_id": "mux-no-pay", "mux_playback_id": "pb-no-pay", "mux_playback_policy": "public"},
    {"id": "ready-without-providers", "status": "ready", "payment_provider": "test", "initial_payment_ref": "pay", "private_link_token_hash": "d" * 64},
    {"id": "private-with-public-playback", "visibility": "private", "circle_id": None, "status": "ready", "payment_provider": "test", "initial_payment_ref": "pay", "private_link_token_hash": "e" * 64, "realtimekit_meeting_id": "m1", "realtimekit_host_participant_id": "p1", "mux_live_stream_id": "l1", "mux_playback_id": "pb1", "mux_playback_policy": "public"},
    {"id": "bad-duration", "max_duration_ms": 1_800_001},
    {"id": "over-12-hours", "max_duration_ms": 45_000_000},
    {"id": "under-authorized", "maximum_charge_cents": 1},
    {"id": "over-authorized", "maximum_charge_cents": 500},
    {"id": "ended-without-end-time", "status": "ended", "started_at": now,
     "hard_deadline_at": "2026-12-21T13:00:00.000Z", "payment_provider": "test",
     "initial_payment_ref": "pay-ended-1", "recording_choice": "none",
     "realtimekit_meeting_id": "rtk-end-1", "realtimekit_host_participant_id": "host-end-1",
     "mux_live_stream_id": "mux-end-1", "mux_playback_id": "pb-end-1", "mux_playback_policy": "public"},
    {"id": "deadline-before-start", "status": "live", "started_at": now,
     "hard_deadline_at": "2026-12-21T11:00:00.000Z", "payment_provider": "test",
     "initial_payment_ref": "pay-live-1", "realtimekit_meeting_id": "rtk-live-1",
     "realtimekit_host_participant_id": "host-live-1", "mux_live_stream_id": "mux-live-1",
     "mux_playback_id": "pb-live-1", "mux_playback_policy": "public"},
    {"id": "ended-recording-missing", "status": "ended", "started_at": now,
     "ended_at": "2026-12-21T12:30:00.000Z", "hard_deadline_at": "2026-12-21T13:00:00.000Z",
     "payment_provider": "test", "initial_payment_ref": "pay-ended-2", "recording_media_item_id": None,
     "realtimekit_meeting_id": "rtk-end-2", "realtimekit_host_participant_id": "host-end-2",
     "mux_live_stream_id": "mux-end-2", "mux_playback_id": "pb-end-2", "mux_playback_policy": "public"},
):
    try:
        insert_broadcast(idempotency_key="key-" + overrides["id"], **overrides)
        raise AssertionError(f"invalid broadcast row unexpectedly accepted: {overrides}")
    except sqlite3.IntegrityError:
        pass

# A broadcast cannot reference a recording owned by another account.
try:
    insert_broadcast(id="cross-account-recording", idempotency_key="key-cross-account-recording", recording_media_item_id="item-b")
    raise AssertionError("cross-account recording reference unexpectedly accepted")
except sqlite3.IntegrityError:
    pass

# Referenced recordings cannot be deleted before the broadcast reference is cleared.
try:
    db.execute("DELETE FROM media_items WHERE id='item-a'")
    raise AssertionError("referenced recording unexpectedly deleted")
except sqlite3.IntegrityError:
    pass

# Public broadcast history keeps its circle association intact.
try:
    db.execute("DELETE FROM circles WHERE id='circle-a'")
    raise AssertionError("circle referenced by a public broadcast unexpectedly deleted")
except sqlite3.IntegrityError:
    pass

# Payment event identifiers are idempotent/unique per provider event.
db.execute(
    """INSERT INTO live_broadcast_payment_events
       (id,broadcast_id,provider,provider_event_id,event_type,amount_cents,status,created_at,provider_occurred_at)
       VALUES('event-a','broadcast-a','provider-x','evt-1','payment.succeeded',250,'succeeded',?,?)""",
    (now, "2026-12-20T11:59:00.000Z"),
)
try:
    db.execute(
        """INSERT INTO live_broadcast_payment_events
           (id,broadcast_id,provider,provider_event_id,event_type,amount_cents,status,created_at)
           VALUES('event-b','broadcast-a','provider-x','evt-1','payment.succeeded',250,'succeeded',?)""",
        (now,),
    )
    raise AssertionError("duplicate provider event unexpectedly accepted")
except sqlite3.IntegrityError:
    pass
assert db.execute(
    "SELECT provider_occurred_at FROM live_broadcast_payment_events WHERE id='event-a'"
).fetchone()[0] == "2026-12-20T11:59:00.000Z"

# Provider event identifiers may repeat across different providers.
db.execute(
    """INSERT INTO live_broadcast_payment_events
       (id,broadcast_id,provider,provider_event_id,event_type,amount_cents,status,created_at)
       VALUES('event-other-provider','broadcast-a','provider-y','evt-1','payment.succeeded',250,'succeeded',?)""",
    (now,),
)

assert db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='live_billing_customers'").fetchone() == ("live_billing_customers",)
assert db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='live_broadcast_email_outbox'").fetchone() == ("live_broadcast_email_outbox",)
assert db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='live_broadcast_refunds'").fetchone() == ("live_broadcast_refunds",)
outbox_columns = {row[1] for row in db.execute("PRAGMA table_info(live_broadcast_email_outbox)")}
assert "admin_alerted_at" in outbox_columns
scheduled_columns = {row[1] for row in db.execute("PRAGMA table_info(live_broadcasts)")}
assert "scheduled_start_at" in scheduled_columns
payment_event_columns = {row[1] for row in db.execute("PRAGMA table_info(live_broadcast_payment_events)")}
refund_columns = {row[1] for row in db.execute("PRAGMA table_info(live_broadcast_refunds)")}
assert "provider_occurred_at" in payment_event_columns
assert "provider_succeeded_at" in refund_columns
assert db.execute("SELECT scheduled_start_at FROM live_broadcasts WHERE id='broadcast-a'").fetchone() == (None,)

db.execute(
    """INSERT INTO live_broadcast_email_outbox
       (id,broadcast_id,dedupe_key,recipient,subject,body,status,attempts,available_at,created_at,updated_at)
       VALUES('outbox-a','broadcast-a','payment:evt-a','a@example.com','Payment processing','Do not pay again.','queued',0,?,?,?)""",
    (now, now, now),
)
try:
    db.execute(
        """INSERT INTO live_broadcast_email_outbox
           (id,broadcast_id,dedupe_key,recipient,subject,body,status,attempts,available_at,created_at,updated_at)
           VALUES('outbox-b','broadcast-a','payment:evt-a','a@example.com','Duplicate','Duplicate','queued',0,?,?,?)""",
        (now, now, now),
    )
    raise AssertionError("duplicate livestream email dedupe key unexpectedly accepted")
except sqlite3.IntegrityError:
    pass
db.execute(
    """INSERT INTO live_broadcast_refunds
       (stripe_refund_id,broadcast_id,payment_reference,payment_stage,amount_cents,currency,status,created_at,updated_at,provider_succeeded_at)
       VALUES('re_test_123','broadcast-a','pi_test_123','initial',250,'usd','pending',?,?,NULL)""",
    (now, now),
)
db.execute(
    """INSERT INTO live_broadcast_refunds
       (stripe_refund_id,broadcast_id,payment_reference,payment_stage,amount_cents,currency,status,created_at,updated_at,provider_succeeded_at)
       VALUES('re_test_124','broadcast-a','pi_test_123','initial',250,'usd','succeeded',?,?,?)""",
    (now, now, "2026-12-20T11:58:00.000Z"),
)
assert db.execute(
    "SELECT provider_succeeded_at FROM live_broadcast_refunds WHERE stripe_refund_id='re_test_124'"
).fetchone()[0] == "2026-12-20T11:58:00.000Z"

print("Livestream migration SQLite checks passed.")


# Admin refund audit records are durable, reasoned, and survive account deletion.
refund_columns = {row[1] for row in db.execute("PRAGMA table_info(admin_refund_records)")}
assert {"stripe_refund_id", "idempotency_key", "account_id", "account_email_snapshot", "payment_reference", "payment_source", "payment_source_id", "original_amount_cents", "amount_cents", "reason", "reason_details", "admin_actor", "status", "failure_reason", "provider_succeeded_at"} <= refund_columns
db.execute(
    """INSERT INTO admin_refund_records
       (id,stripe_refund_id,idempotency_key,account_id,account_email_snapshot,payment_reference,
        payment_source,payment_source_id,original_amount_cents,amount_cents,currency,reason,
        reason_details,admin_actor,status,created_at,updated_at)
       VALUES('refund-a','re_admin_123','admin_refund:12345678-1234-1234-1234-123456789012',
        'acct-b','b@example.com','pi_admin_123','hosted_storage','invoice-b',5000,2500,'usd',
        'unqualified_dispute','Reviewed the dispute and documented the supporting evidence.',
        'admin','succeeded',?,?)""",
    (now, now),
)
assert db.execute(
    "SELECT reason,amount_cents,account_email_snapshot FROM admin_refund_records WHERE id='refund-a'"
).fetchone() == ("unqualified_dispute", 2500, "b@example.com")
try:
    db.execute(
        """INSERT INTO admin_refund_records
           (id,idempotency_key,account_id,account_email_snapshot,payment_reference,payment_source,
            payment_source_id,original_amount_cents,amount_cents,currency,reason,reason_details,
            admin_actor,status,created_at,updated_at)
           VALUES('refund-invalid','admin_refund:22345678-1234-1234-1234-123456789012',
            'acct-b','b@example.com','pi_admin_123','hosted_storage','invoice-b',100,101,'usd',
            'unqualified_dispute','A documented reason.','admin','pending',?,?)""",
        (now, now),
    )
    raise AssertionError("refund above original payment amount unexpectedly accepted")
except sqlite3.IntegrityError:
    pass
# The audit row is deliberately independent of the live account FK.
db.execute("DELETE FROM media_items WHERE account_id='acct-b'")
db.execute("DELETE FROM media_accounts WHERE id='acct-b'")
assert db.execute(
    "SELECT account_email_snapshot,reason,amount_cents FROM admin_refund_records WHERE id='refund-a'"
).fetchone() == ("b@example.com", "unqualified_dispute", 2500)


# Account issue requests enforce a fixed category list and mandatory notes.
issue_columns = {row[1] for row in db.execute("PRAGMA table_info(media_account_issues)")}
assert {"account_id", "account_email_snapshot", "category", "notes", "status", "created_at", "updated_at"} <= issue_columns
db.execute(
    """INSERT INTO media_account_issues
       (id,account_id,account_email_snapshot,category,notes,status,created_at,updated_at)
       VALUES('issue-a','acct-a','a@example.com','other','I cannot complete an action in my account portal.','open',?,?)""",
    (now, now),
)
assert db.execute("SELECT status,category FROM media_account_issues WHERE id='issue-a'").fetchone() == ("open", "other")
try:
    db.execute(
        """INSERT INTO media_account_issues
           (id,account_id,account_email_snapshot,category,notes,status,created_at,updated_at)
           VALUES('issue-invalid','acct-a','a@example.com','not-a-category','I cannot complete an action.','open',?,?)""",
        (now, now),
    )
    raise AssertionError("unsupported account issue category unexpectedly accepted")
except sqlite3.IntegrityError:
    pass