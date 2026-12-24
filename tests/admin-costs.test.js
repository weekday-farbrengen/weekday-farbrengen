import test from 'node:test';
import assert from 'node:assert/strict';
import { handleAdminCostRoute, currentMonth, monthBounds } from '../src/admin-costs.js';

test('financial reporting month follows New York local time at UTC month boundaries',()=>{
 assert.equal(currentMonth(new Date('2027-01-01T04:30:00.000Z')),'2026-12');
 assert.equal(currentMonth(new Date('2027-01-01T05:30:00.000Z')),'2027-01');
});
test('financial reporting month boundaries account for New York daylight saving time',()=>{
 assert.deepEqual(monthBounds('2026-03'),{
  start:'2026-03-01T05:00:00.000Z',
  end:'2026-04-01T04:00:00.000Z'
 });
 assert.deepEqual(monthBounds('2026-11'),{
  start:'2026-11-01T04:00:00.000Z',
  end:'2026-12-01T05:00:00.000Z'
 });
});
function database(){
 const queries=[];
 return {queries,
  prepare(sql){
   queries.push(sql);
   return {bind(...args){this.args=args;return this},async all(){return {results:[]}},async first(){
    if(sql.includes('live_broadcast_payment_events'))return {gross_cents:250,successful_charges:1};
    if(sql.includes('live_broadcast_refunds'))return {refunded_cents:50};
    if(sql.includes('media_storage_receipts'))return {gross_cents:76,successful_receipts:1};
    if(sql.includes('media_storage_refunds'))return {refunded_cents:20};
    if(sql.includes('FROM live_broadcasts'))return {live_minutes:30,broadcasts:1,saved_recordings:0};
    if(sql.includes('admin_cost_month_status'))return null;
    return null;
   },async run(){return {meta:{changes:1}}}};
  },
  async batch(){return []}
 };
}
test('monthly report includes only recorded actual receipts, refunds and ledger costs',async()=>{
 const DB=database();
 const response=await handleAdminCostRoute({request:new Request('https://example.test/api/admin/costs/report?month=2026-12'),env:{DB},json:data=>Response.json(data),body:async()=>({})});
 const report=await response.json();
 assert.equal(report.report_basis,'actuals_only');
 assert.equal(report.revenue.livestream_cents,200);
 assert.equal(report.revenue.hosted_storage_cents,56);
 assert.equal(report.revenue.total_cents,256);
 assert.equal(report.costs.actual_cents,0);
 assert.equal(report.net_cents,256);
 assert.equal(report.activity.gross_livestream_receipts_cents,250);
 assert.equal(report.activity.refunds_cents,70);
 assert.equal(report.activity.gross_hosted_storage_receipts_cents,76);
 assert.equal(report.activity.hosted_storage_refunds_cents,20);
 assert.equal(report.activity.successful_hosted_storage_receipts,1);
 assert.ok(DB.queries.some(sql=>sql.includes('provider_occurred_at')));
 assert.ok(DB.queries.some(sql=>sql.includes('provider_succeeded_at')));
 assert.ok(DB.queries.some(sql=>sql.includes('live_broadcast_refunds')&&sql.includes('admin_refund_records')&&sql.includes('GROUP BY stripe_refund_id')));
 assert.ok(DB.queries.some(sql=>sql.includes('media_storage_refunds')&&sql.includes('admin_refund_records')&&sql.includes('GROUP BY stripe_refund_id')));
 const refundQueries=DB.queries.filter(sql=>sql.includes('admin_refund_records')&&sql.includes('GROUP BY stripe_refund_id'));
 assert.equal(refundQueries.length,2);
 assert.ok(refundQueries.every(sql=>sql.includes('WHERE succeeded=1')));
 assert.ok(refundQueries.some(sql=>sql.includes("payment_source='hosted_storage'")));
 assert.ok(refundQueries.some(sql=>sql.includes("payment_source IN ('livestream_initial','livestream_final')")));
 assert.ok(DB.queries.some(sql=>sql.includes("event_type='payment_intent.succeeded' AND status='succeeded'")));
 assert.ok(DB.queries.some(sql=>sql.includes("provider_occurred_at")));
 assert.ok(DB.queries.every(sql=>!sql.includes("status IN ('succeeded','refunded')")));
 assert.equal('provider_estimate_cents' in report.costs,false);
 assert.equal('stripe_estimate_cents' in report.costs,false);
 assert.equal('livestream_unit_economics' in report,false);
 assert.ok(report.warnings.some(x=>x.includes('Mux')));
 assert.ok(report.confidence.includes('Actuals only'));
});
test('future reporting months are rejected',async()=>{
 const response=await handleAdminCostRoute({request:new Request('https://example.test/api/admin/costs/report?month=2099-01'),env:{DB:database()},json:(data,status)=>Response.json(data,{status}),body:async()=>({})});
 assert.equal(response.status,400);
});
test('invalid reporting month is rejected',async()=>{
 const response=await handleAdminCostRoute({request:new Request('https://example.test/api/admin/costs/report?month=2026-13'),env:{DB:database()},json:(data,status)=>Response.json(data,{status}),body:async()=>({})});
 assert.equal(response.status,400);
});
test('ledger entry validation rejects invalid categories and future months',async()=>{
 const response=await handleAdminCostRoute({request:new Request('https://example.test/api/admin/costs/entries',{method:'POST'}),env:{DB:database()},json:(data,status)=>Response.json(data,{status}),body:async()=>({period_month:'2099-01',category:'unknown',vendor:'Provider',description:'Invoice',amount_cents:100,entry_kind:'expense'})});
 assert.equal(response.status,400);
});


test('admin refund requires a documented unqualified-dispute reason before any provider action',async()=>{
 let databaseTouched=false;
 const DB={prepare(){databaseTouched=true;throw new Error('Database should not be touched for invalid input')}};
 const response=await handleAdminCostRoute({
  request:new Request('https://example.test/api/admin/refunds',{method:'POST',headers:{'content-type':'application/json'},body:'{}'}),
  env:{DB},json:(data,status=200)=>Response.json(data,{status}),body:async()=>({
   account_id:'account-12345678',payment_reference:'pi_123456789',amount_cents:250,
   reason:'unqualified_dispute',reason_details:'Too short',idempotency_key:'admin_refund:12345678-1234-1234-1234-123456789012'
  })
 });
 assert.equal(response.status,400);
 assert.match((await response.json()).error,/at least 20 characters/);
 assert.equal(databaseTouched,false);
});


test('admin refund requires a documented unqualified-dispute reason before any provider action',async()=>{
 let databaseTouched=false;
 const DB={prepare(){databaseTouched=true;throw new Error('Database should not be touched for invalid input')}};
 const response=await handleAdminCostRoute({
  request:new Request('https://example.test/api/admin/refunds',{method:'POST',headers:{'content-type':'application/json'},body:'{}'}),
  env:{DB},json:(data,status=200)=>Response.json(data,{status}),body:async()=>({
   account_id:'account-12345678',payment_reference:'pi_123456789',amount_cents:250,
   reason:'unqualified_dispute',reason_details:'Too short',idempotency_key:'admin_refund:12345678-1234-1234-1234-123456789012'
  })
 });
 assert.equal(response.status,400);
 assert.match((await response.json()).error,/at least 20 characters/);
 assert.equal(databaseTouched,false);
});
