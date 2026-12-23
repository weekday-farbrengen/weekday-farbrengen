import test from 'node:test';
import assert from 'node:assert/strict';
import { handleAdminCostRoute } from '../src/admin-costs.js';

function database(){
 return {
  prepare(sql){
   return {bind(...args){this.args=args;return this},async all(){return {results:[]}},async first(){
    if(sql.includes('live_broadcast_payment_events'))return {gross_cents:250,successful_charges:1};
    if(sql.includes('FROM live_broadcasts'))return {live_minutes:30,broadcasts:1,saved_recordings:0};
    if(sql.includes('admin_cost_month_status'))return null;
    return null;
   },async run(){return {meta:{changes:1}}}};
  },
  async batch(){return []}
 };
}
test('monthly cost report calculates revenue, provider estimate, Stripe fees and a conservative one-viewer cushion',async()=>{
 const response=await handleAdminCostRoute({request:new Request('https://example.test/api/admin/costs/report?month=2026-12'),env:{DB:database()},json:data=>Response.json(data),body:async()=>({})});
 const report=await response.json();
 assert.equal(report.revenue.total_cents,250);
 assert.equal(report.costs.provider_estimate_cents,113.4);
 assert.equal(report.costs.stripe_estimate_cents,37.25);
 assert.equal(report.livestream_unit_economics.price_per_30_minutes_cents,250);
 assert.equal(report.livestream_unit_economics.estimated_cushion_per_30_minutes_cents,99.35);
 assert.equal(report.month_status.external_costs_confirmed,0);
 assert.ok(report.warnings.length>=2);
});
test('invalid reporting month is rejected',async()=>{
 const response=await handleAdminCostRoute({request:new Request('https://example.test/api/admin/costs/report?month=2026-13'),env:{DB:database()},json:data=>Response.json(data,{status:400}),body:async()=>({})});
 assert.equal(response.status,400);
});
test('ledger entry validation rejects invalid categories and amounts',async()=>{
 const response=await handleAdminCostRoute({request:new Request('https://example.test/api/admin/costs/entries',{method:'POST'}),env:{DB:database()},json:(data,status)=>Response.json(data,{status}),body:async()=>({period_month:'2026-12',category:'unknown',vendor:'Provider',description:'Invoice',amount_cents:100,entry_kind:'expense'})});
 assert.equal(response.status,400);
});
