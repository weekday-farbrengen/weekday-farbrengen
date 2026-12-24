import test from "node:test";
import assert from "node:assert/strict";
import { isStaleHostedStorageInvoiceEvent } from "../src/media/subscription-webhook.js";

test("older invoice events cannot overwrite newer hosted-storage payment state", () => {
  assert.equal(isStaleHostedStorageInvoiceEvent(1_800_000_100, 1_800_000_099), true);
  assert.equal(isStaleHostedStorageInvoiceEvent(1_800_000_100, 1_800_000_100), false);
  assert.equal(isStaleHostedStorageInvoiceEvent(1_800_000_100, 1_800_000_101), false);
  assert.equal(isStaleHostedStorageInvoiceEvent(null, 1_800_000_101), false);
  assert.equal(isStaleHostedStorageInvoiceEvent(1_800_000_100, 1_800_000_100, "paid", "invoice.payment_failed"), true);
  assert.equal(isStaleHostedStorageInvoiceEvent(1_800_000_100, 1_800_000_100, "past_due", "invoice.paid"), false);
});
