import test from "node:test";
import assert from "node:assert/strict";
import { handleMediaStorageAdminRoute } from "../src/media/storage-requests.js";

const requestId = "22222222-2222-4222-8222-222222222222";
const accountId = "11111111-1111-4111-8111-111111111111";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
}
function makeEnv(status = "pending") {
  const calls = { sql: [], batch: [], email: [] };
  const DB = {
    prepare(sql) {
      return {
        bind(...values) {
          calls.sql.push({ sql, values });
          return {
            sql,
            first: async () => sql.includes("FROM media_storage_requests r") && status === "pending"
              ? { id: requestId, account_id: accountId, reason: "Long recordings need more room.", email_normalized: "tester@example.com" }
              : null,
            run: async () => ({ meta: { changes: 1 } })
          };
        }
      };
    },
    batch: async statements => {
      calls.batch.push(statements.map(s => s.sql));
      return statements.map(() => ({ meta: { changes: 1 } }));
    }
  };
  return { calls, env: { DB } };
}
async function submit(mock, decision, sendEmail = async () => true) {
  return handleMediaStorageAdminRoute({
    request: new Request("https://weekday-farbrengen.example/api/admin/media/storage-requests/" + requestId, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: decision })
    }),
    env: mock.env, json,
    body: async request => request.json(),
    sendEmail
  });
}

test("admin approval grants exactly 2 GiB and sends the account a decision email", async () => {
  const mock = makeEnv();
  let emailArgs;
  const response = await submit(mock, "approved", async (...args) => { emailArgs = args; return true; });
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.grantBytes, 2147483648);
  assert.equal(result.status, "approved");
  assert.equal(emailArgs[1], "tester@example.com");
  assert.ok(mock.calls.batch[0].some(sql => sql.includes("INSERT INTO media_storage_grants")));
  assert.ok(mock.calls.batch[0].some(sql => sql.includes("UPDATE media_storage_requests")));
  assert.ok(mock.calls.sql.some(call => call.sql.includes("INSERT INTO media_audit_log")));
});

test("admin rejection does not create a storage grant", async () => {
  const mock = makeEnv();
  const response = await submit(mock, "rejected");
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.grantBytes, 0);
  assert.equal(mock.calls.batch[0].length, 1);
  assert.equal(mock.calls.batch[0][0].includes("UPDATE media_storage_requests"), true);
});

test("admin cannot review a request that is no longer pending", async () => {
  const mock = makeEnv("approved");
  const response = await submit(mock, "approved");
  assert.equal(response.status, 404);
  assert.equal(mock.calls.batch.length, 0);
});

test("admin review accepts only approved or rejected decisions", async () => {
  const mock = makeEnv();
  const response = await submit(mock, "delete");
  assert.equal(response.status, 400);
  assert.equal(mock.calls.batch.length, 0);
});
