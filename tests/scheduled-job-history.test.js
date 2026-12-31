import test from "node:test";
import assert from "node:assert/strict";
import { classifyScheduledOutcome, recoverStaleScheduledRuns } from "../src/scheduled-job-history.js";

test("scheduled jobs with no due work are recorded as skipped with a reason", () => {
  assert.deepEqual(classifyScheduledOutcome("unstarted_livestream_refunds", { due: false }), {
    name: "unstarted_livestream_refunds", status: "skipped", reason: "No due work was found."
  });
  assert.equal(classifyScheduledOutcome("archive", 0).status, "skipped");
  assert.equal(classifyScheduledOutcome("livestream_deadlines", { due: 0, outcomes: [] }).status, "skipped");
});

test("retryable due work that did not complete is recorded as failed with its reason", () => {
  assert.deepEqual(classifyScheduledOutcome("unstarted_livestream_refunds", {
    due: true, claimed: true, refunded: false, reason: "payment_intent_still_processing"
  }), {
    name: "unstarted_livestream_refunds", status: "failed", reason: "payment_intent_still_processing"
  });
});

test("work claimed by another worker is recorded as skipped rather than failed", () => {
  assert.deepEqual(classifyScheduledOutcome("livestream_settlements", {
    due: true, claimed: false
  }), {
    name: "livestream_settlements", status: "skipped",
    reason: "Another worker already owns this work item."
  });
});

test("pending or processing child work cannot be reported as a successful scheduled batch", () => {
  assert.equal(classifyScheduledOutcome("archive", {
    outcomes: [{ status: "processing", reason: "verification is still pending" }]
  }).status, "failed");
  assert.equal(classifyScheduledOutcome("recording_imports", {
    outcomes: [{ status: "pending", reason: "provider is still processing" }]
  }).status, "failed");
  assert.equal(classifyScheduledOutcome("livestream_settlements", {
    status: "processing", reason: "provider is still processing"
  }).status, "failed");
});

test("a nonzero count is recorded as succeeded", () => {
  assert.deepEqual(classifyScheduledOutcome("archive", 3), {
    name: "archive", status: "succeeded"
  });
});

test("provider shutdown retry_pending child outcomes make the scheduled run fail", () => {
  const result = classifyScheduledOutcome("livestream_deadlines", {
    checkedAt: "2026-12-31T12:00:00.000Z",
    due: 1,
    outcomes: [
      { broadcastId: "broadcast-a", status: "retry_pending", failedProviders: 1 }
    ]
  });
  assert.equal(result.status, "failed");
  assert.match(result.reason, /broadcast-a/);
});

test("recording visibility reconciliation failure is not reported as success", () => {
  const result = classifyScheduledOutcome("recording_imports", {
    due: true, reconciledVisibility: false, errorCode: "recording_visibility_reconcile_failed"
  });
  assert.equal(result.status, "failed");
  assert.match(result.reason, /recording_visibility_reconcile_failed/);
});

test("Mux cleanup with remaining assets is recorded as failed", () => {
  const result = classifyScheduledOutcome("mux_cleanup", { checked: 4, cleaned: 2 });
  assert.equal(result.status, "failed");
  assert.match(result.reason, /2 Mux asset/);
});

test("email outbox retries and dead letters are visible as failed scheduled work", () => {
  assert.equal(classifyScheduledOutcome("email_outbox", { processed: 3, sent: 1, retried: 1, dead: 1 }).status, "failed");
});

test("stale running scheduled history rows are failed with a recovery reason", async () => {
  let call;
  const env = {
    DB: {
      prepare(sql) {
        return { bind(...args) {
          call = { sql, args };
          return { async run() { return { meta: { changes: 2 } }; } };
        }};
      }
    }
  };
  const nowIso = "2026-12-31T12:00:00.000Z";
  const recovered = await recoverStaleScheduledRuns(env, nowIso);
  assert.equal(recovered, 2);
  assert.match(call.sql, /status='failed'/);
  assert.match(call.sql, /status='running' AND started_at<\?/);
  assert.equal(call.args[0], nowIso);
  assert.equal(call.args[1], nowIso);
  assert.equal(call.args[3], "2026-12-31T11:45:00.000Z");
  assert.match(call.args[2], /did not finalize within the recovery window/);
});
