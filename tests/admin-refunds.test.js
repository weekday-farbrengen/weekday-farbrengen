import test from "node:test";
import assert from "node:assert/strict";
import { handleAdminCostRoute } from "../src/admin-costs.js";

const account={id:"acct_12345678",email_normalized:"owner@example.com",status:"active"};
function responseJson(data,status=200){return Response.json(data,{status});}
function makeDb({totalRefunds=0,paymentRefunded=0,payment=true}={}){
 const calls=[];
 const record={id:"refund_record_123",stripe_refund_id:null,status:"pending"};
 return {
  calls,record,
  prepare(sql){
   const statement={sql,args:[],bind(...args){this.args=args;return this;},
    async first(){
     calls.push({kind:"first",sql,args:this.args});
     if(sql.includes("FROM media_accounts WHERE id=?"))return account;
     if(sql.includes("SELECT * FROM (")&&sql.includes("livestream_initial"))return payment?{
      account_id:account.id,payment_source_id:"broadcast_123",payment_source:"livestream_initial",
      payment_reference:"pi_1234567890",original_amount_cents:2500,payment_status:"succeeded"
     }:null;
     if(sql.includes("SELECT COALESCE(SUM(amount_cents),0) AS total_cents")&&sql.includes("succeeded=1"))return {total_cents:totalRefunds};
     if(sql.includes("SELECT COALESCE(SUM(amount_cents),0) AS total_cents"))return {total_cents:paymentRefunded};
     return null;
    },
    async all(){
     calls.push({kind:"all",sql,args:this.args});
     if(sql.includes("FROM media_accounts WHERE email_normalized LIKE"))return {results:[account]};
     if(sql.includes("FROM media_accounts a JOIN"))return {results:[account]};
     if(sql.includes("FROM admin_refund_records WHERE account_id=?"))return {results:[]};
     if(sql.includes("FROM live_broadcast_refunds r JOIN live_broadcasts"))return {results:[]};
     if(sql.includes("FROM media_storage_refunds r JOIN media_storage_receipts"))return {results:[]};
     if(sql.includes("SELECT * FROM (")&&sql.includes("livestream_initial"))return {results:[]};
     return {results:[]};
    },
    async run(){
     calls.push({kind:"run",sql,args:this.args});
     if(sql.includes("INSERT INTO admin_refund_records"))return {meta:{changes:1}};
     if(sql.includes("UPDATE admin_refund_records SET stripe_refund_id")){
      record.stripe_refund_id=this.args[0];record.status=this.args[1];
      return {meta:{changes:1}};
     }
     return {meta:{changes:1}};
    }};
   return statement;
  }
 };
}
const invoke=async({method="GET",path,db,data,env={}})=>handleAdminCostRoute({
 request:new Request("https://example.test"+path,{method,headers:{"content-type":"application/json"},...(data?{body:JSON.stringify(data)}:{})}),
 env:{DB:db,...env},json:responseJson,body:async req=>req.json()
});

test("refund account is flagged only when confirmed cumulative refunds exceed $20 and account remains active",async()=>{
 for(const [total,flag] of [[2000,false],[2001,true]]){
  const db=makeDb({totalRefunds:total});
  const response=await invoke({path:"/api/admin/refunds/accounts?q=owner",db});
  assert.equal(response.status,200);
  const data=await response.json();
  assert.equal(data.accounts[0].requires_review,flag);
  assert.equal(data.accounts[0].account_functioning_normally,true);
  assert.equal(data.accounts[0].status,"active");
  assert.equal(data.accounts[0].successful_refunds_cents,total);
 }
});

test("dedicated admin review queue lists red-flag accounts without changing their active status",async()=>{
 const db=makeDb({totalRefunds:2001});
 const response=await invoke({path:"/api/admin/refunds/review",db});
 assert.equal(response.status,200);
 const data=await response.json();
 assert.equal(data.threshold_cents,2000);
 assert.equal(data.accounts.length,1);
 assert.equal(data.accounts[0].requires_review,true);
 assert.equal(data.accounts[0].account_functioning_normally,true);
 assert.equal(data.accounts[0].status,"active");
});

test("unqualified dispute requires meaningful supporting review notes",async()=>{
 const db=makeDb();
 const response=await invoke({method:"POST",path:"/api/admin/refunds",db,data:{
  account_id:account.id,payment_reference:"pi_1234567890",amount_cents:100,idempotency_key:"admin_refund:123e4567-e89b-42d3-a456-426614174000",
  reason:"unqualified_dispute",reason_details:"Noted"
 }});
 assert.equal(response.status,400);
 assert.equal(db.calls.length,0);
});

test("admin refund cannot exceed the remaining amount of its original payment",async()=>{
 const db=makeDb({paymentRefunded:2450});
 const response=await invoke({method:"POST",path:"/api/admin/refunds",db,data:{
  account_id:account.id,payment_reference:"pi_1234567890",amount_cents:100,idempotency_key:"admin_refund:123e4567-e89b-42d3-a456-426614174001",
  reason:"unqualified_dispute",reason_details:"Reviewed evidence and confirmed this dispute did not qualify for the requested remedy."
 }});
 assert.equal(response.status,409);
 assert.ok(db.calls.some(x=>x.sql.includes("SELECT COALESCE(SUM(amount_cents),0) AS total_cents")));
 assert.ok(!db.calls.some(x=>x.sql.includes("INSERT INTO admin_refund_records")));
});

test("admin refund records account, reason, payment and confirmed Stripe refund details",async()=>{
 const db=makeDb({totalRefunds:1200});
 const originalFetch=globalThis.fetch;
 let stripeRequest;
 globalThis.fetch=async(url,options)=>{
  stripeRequest={url:String(url),options};
  return new Response(JSON.stringify({
   id:"re_1234567890",payment_intent:"pi_1234567890",amount:1200,currency:"usd",status:"succeeded"
  }),{status:200,headers:{"content-type":"application/json"}});
 };
 try{
  const response=await invoke({method:"POST",path:"/api/admin/refunds",db,data:{
   account_id:account.id,payment_reference:"pi_1234567890",amount_cents:1200,idempotency_key:"admin_refund:123e4567-e89b-42d3-a456-426614174000",
   reason:"unqualified_dispute",
   reason_details:"Reviewed the submitted evidence and account history; this dispute did not qualify for the requested remedy."
  },env:{STRIPE_SECRET_KEY:"sk_test_123456789"}});
  assert.equal(response.status,201);
  const result=await response.json();
  assert.equal(result.status,"succeeded");
  assert.equal(result.refund_id,"re_1234567890");
  assert.equal(stripeRequest.options.headers["idempotency-key"].startsWith("admin_refund:"),true);
  const insert=db.calls.find(x=>x.sql.includes("INSERT INTO admin_refund_records"));
  assert.ok(insert&&insert.args.includes("unqualified_dispute"));
  const stripeParams=new URLSearchParams(stripeRequest.options.body);
  assert.equal(stripeParams.get("metadata[admin_refund_record_id]"),insert.args[0]);
  assert.equal(stripeParams.get("metadata[admin_refund_reason]"),"unqualified_dispute");
  assert.ok(db.calls.some(x=>x.sql.includes("UPDATE admin_refund_records SET stripe_refund_id")));
  assert.ok(!db.calls.some(x=>x.sql.includes("UPDATE live_broadcasts SET initial_payment_status='refunded'")),
    "a partial refund must not mark the original livestream payment fully refunded");
 }finally{globalThis.fetch=originalFetch}
});

test("a fully refunded livestream payment is marked refunded only after Stripe confirms the full cumulative amount",async()=>{
 const db=makeDb({totalRefunds:2500});
 const originalFetch=globalThis.fetch;
 globalThis.fetch=async()=>new Response(JSON.stringify({
  id:"re_full_123456789",payment_intent:"pi_1234567890",amount:2500,currency:"usd",status:"succeeded"
 }),{status:200,headers:{"content-type":"application/json"}});
 try{
  const response=await invoke({method:"POST",path:"/api/admin/refunds",db,data:{
   account_id:account.id,payment_reference:"pi_1234567890",amount_cents:2500,
   idempotency_key:"admin_refund:123e4567-e89b-42d3-a456-426614174002",
   reason:"service_issue",reason_details:"The livestream could not be delivered as scheduled; the full charge is being refunded."
  },env:{STRIPE_SECRET_KEY:"sk_test_123456789"}});
  assert.equal(response.status,201);
  assert.ok(db.calls.some(x=>x.sql.includes("UPDATE live_broadcasts SET initial_payment_status='refunded'")));
 }finally{globalThis.fetch=originalFetch}
});
