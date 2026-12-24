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


test("authenticated account can submit an issue with a supported category and required notes",async()=>{
  const calls=[];
  const account={id:"acct-user-123",email_normalized:"user@example.com"};
  const DB={prepare(sql){return {sql,args:[],bind(...args){this.args=args;return this;},
    async first(){calls.push({kind:"first",sql,args:this.args});return account},
    async all(){calls.push({kind:"all",sql,args:this.args});return {results:[]}},
    async run(){calls.push({kind:"run",sql,args:this.args});return {meta:{changes:1}}}
  }}};
  let adminNotice="",userEmail="";
  const response=await handleMediaAccountIssueRoute({
    request:new Request("https://example.test/api/media/issues",{method:"POST",headers:{
      "content-type":"application/json","cookie":"__Host-wf_media_session="+"a".repeat(64)
    },body:JSON.stringify({category:"other",notes:"I cannot find the recording I uploaded yesterday."})}),
    env:{DB},json,
    notifyAdmin:async(_env,_type,_title,details)=>{adminNotice=details},
    sendEmail:async(_env,to,subject,body)=>{userEmail=to+" "+subject+" "+body;return true}
  });
  assert.equal(response.status,201);
  const result=await response.json();
  assert.equal(result.issue.category,"other");
  assert.equal(result.issue.status,"open");
  assert.ok(calls.some(call=>call.kind==="run"&&call.sql.includes("INSERT INTO media_account_issues")&&call.args.includes(account.id)));
  assert.ok(calls.some(call=>call.kind==="run"&&call.sql.includes("INSERT INTO media_audit_log")));
  assert.match(adminNotice,/user@example.com/);
  assert.match(userEmail,/user@example.com/);
});

test("authenticated issue history is scoped to the session account",async()=>{
  const account={id:"acct-user-456",email_normalized:"second@example.com"};
  let issueQuery;
  const DB={prepare(sql){return {sql,bind(...args){this.args=args;return this},
    async first(){return account},
    async all(){issueQuery={sql,args:this.args};return {results:[]}},
    async run(){return {meta:{changes:1}}}
  }}};
  const response=await handleMediaAccountIssueRoute({
    request:new Request("https://example.test/api/media/issues",{method:"GET",headers:{
      "cookie":"__Host-wf_media_session="+"b".repeat(64)
    }}),
    env:{DB},json
  });
  assert.equal(response.status,200);
  assert.match(issueQuery.sql,/WHERE account_id=\?/);
  assert.deepEqual(issueQuery.args,[account.id]);
});


test("authenticated issue submission rejects unsupported categories and short notes before insertion",async()=>{
 let inserts=0;
 const DB={prepare(sql){return {bind(){return this},async first(){return {id:"acct-valid",email_normalized:"valid@example.com"}},async run(){inserts++;return {meta:{changes:1}}}}}};
 for(const data of [
  {category:"not-a-category",notes:"This note is long enough to pass the minimum length."},
  {category:"other",notes:"Too short"}
 ]){
  const response=await handleMediaAccountIssueRoute({
   request:new Request("https://example.test/api/media/issues",{method:"POST",headers:{
    "content-type":"application/json","cookie":"__Host-wf_media_session="+"c".repeat(64)
   },body:JSON.stringify(data)}),
   env:{DB},json
  });
  assert.equal(response.status,400);
 }
 assert.equal(inserts,0);
});

test("admin issue status changes are audited and notify the account holder",async()=>{
 const calls=[];
 const issue={id:"11111111-1111-4111-8111-111111111111",account_id:"acct-user-789",account_email_snapshot:"owner@example.com",status:"open"};
 const DB={prepare(sql){return {sql,args:[],bind(...args){this.args=args;return this},
  async first(){calls.push({kind:"first",sql,args:this.args});return issue},
  async run(){calls.push({kind:"run",sql,args:this.args});return {meta:{changes:1}}}
 }}};
 let email="";
 const response=await handleAdminMediaAccountIssueRoute({
  request:new Request("https://example.test/api/admin/media/issues/"+issue.id,{method:"POST"}),
  env:{DB},json,body:async()=>({status:"resolved"}),
  sendEmail:async(_env,to,subject,body)=>{email=to+" "+subject+" "+body}
 });
 assert.equal(response.status,200);
 assert.ok(calls.some(x=>x.kind==="run"&&x.sql.includes("UPDATE media_account_issues")&&x.args.includes("resolved")));
 assert.ok(calls.some(x=>x.kind==="run"&&x.sql.includes("INSERT INTO media_audit_log")&&x.args.includes("account.issue.resolved")));
 assert.match(email,/owner@example.com/);
 assert.match(email,/resolved/);
});
