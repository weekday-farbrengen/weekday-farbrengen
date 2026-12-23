import test from "node:test";
import assert from "node:assert/strict";
import { processLivestreamEmailOutbox } from "../src/livestream/notifications.js";

function mockDb(item) {
  const writes = [];
  const batches = [];
  return {
    writes, batches,
    async batch(statements) {
      batches.push(statements);
      for (const statement of statements) writes.push({ sql: statement.sql, args: statement.args });
      return statements.map(() => ({ meta: { changes: 1 } }));
    },
    prepare(sql) {
      return { bind(...args) {
        return {
          sql, args,
          async all() { return { results: item ? [item] : [] }; },
          async run() { writes.push({ sql, args }); return { meta: { changes: 1 } }; }
        };
      }};
    }
  };
}

test("livestream email outbox marks successful delivery as sent", async () => {
  const DB = mockDb({
    id: "outbox_12345678", broadcast_id: "broadcast_12345678",
    recipient: "host@example.com", subject: "Payment succeeded",
    body: "Your payment succeeded.", attempts: 0
  });
  let calls = 0;
  const result = await processLivestreamEmailOutbox({
    DB, RESEND_API_KEY: "test"
  }, { nowMs: Date.parse("2026-12-22T03:00:00.000Z"), sendEmail: async () => { calls++; return true; } });
  assert.deepEqual(result, { processed: 1, sent: 1, retried: 0, dead: 0 });
  assert.equal(calls, 1);
  assert.ok(DB.writes.some(write => /SET status='sent'/.test(write.sql)));
});

test("livestream email outbox retries failed delivery with a delayed next attempt", async () => {
  const DB = mockDb({
    id: "outbox_12345678", broadcast_id: "broadcast_12345678",
    recipient: "host@example.com", subject: "Refund pending",
    body: "Your refund is processing.", attempts: 0
  });
  const nowMs = Date.parse("2026-12-22T03:00:00.000Z");
  let sendOptions;
  const result = await processLivestreamEmailOutbox({ DB }, {
    nowMs, sendEmail: async (_env, _to, _subject, _body, options) => {
      sendOptions = options;
      return { sent: false, error: "Resend rejected the message with HTTP 403." };
    }
  });
  assert.deepEqual(result, { processed: 1, sent: 0, retried: 1, dead: 0 });
  const retry = DB.writes.find(write => /SET status='queued'/.test(write.sql));
  assert.ok(retry);
  assert.equal(retry.args[0], new Date(nowMs + 60_000).toISOString());
  assert.equal(retry.args[1], "Resend rejected the message with HTTP 403.");
  assert.equal(sendOptions.suppressFailureLog, true);
  assert.equal(sendOptions.returnFailureReason, true);
});

test("livestream email outbox creates an admin alert after the retry limit", async () => {
  const DB = mockDb({
    id: "outbox_12345678", broadcast_id: "broadcast_12345678",
    recipient: "host@example.com", subject: "Refund failed",
    body: "Please contact support.", attempts: 11
  });
  const result = await processLivestreamEmailOutbox({ DB }, {
    nowMs: Date.parse("2026-12-22T03:00:00.000Z"), sendEmail: async () => false
  });
  assert.deepEqual(result, { processed: 1, sent: 0, retried: 0, dead: 1 });
  assert.ok(DB.writes.some(write => write.args.includes("livestream_email_delivery_exhausted")));
  const terminal = DB.writes.find(write => /SET status='dead'/.test(write.sql));
  assert.ok(terminal);
  const alertBatch = DB.batches.find(batch => batch.some(statement => statement.sql.includes("INSERT INTO admin_notifications")));
  assert.ok(alertBatch, "dead-letter state and admin alert should be committed in one D1 batch");
  assert.ok(alertBatch.some(statement => statement.sql.includes("admin_alerted_at IS NULL")));
  assert.ok(alertBatch.some(statement => statement.sql.includes("SET admin_alerted_at=?")));
});
