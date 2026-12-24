import test from "node:test";
import assert from "node:assert/strict";
import { handleMediaAccountIssueRoute, handleAdminMediaAccountIssueRoute } from "../src/media/issues.js";

const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json"}});
const env={DB:{prepare(){throw new Error("Database must not be accessed before authentication or validation")}}};

test("account issue requests require an authenticated hosted-media session",async()=>{
  const response=await handleMediaAccountIssueRoute({
    request:new Request("https://example.test/api/media/issues",{method:"GET"}),
    env,json
  });
  assert.equal(response.status,401);
  assert.match((await response.json()).error,/Sign in/);
});

test("account issue route ignores unrelated paths",async()=>{
  const response=await handleMediaAccountIssueRoute({
    request:new Request("https://example.test/api/media/not-issues",{method:"GET"}),
    env,json
  });
  assert.equal(response,null);
});

test("admin issue route rejects unsupported statuses before database access",async()=>{
  const response=await handleAdminMediaAccountIssueRoute({
    request:new Request("https://example.test/api/admin/media/issues/11111111-1111-4111-8111-111111111111",{method:"POST"}),
    env,json,body:async()=>({status:"deleted"})
  });
  assert.equal(response.status,400);
  assert.match((await response.json()).error,/Choose open/);
});
