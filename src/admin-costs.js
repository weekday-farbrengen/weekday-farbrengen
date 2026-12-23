const CATEGORIES=new Set(['mux','realtimekit','r2','workers','d1','email','stripe','taxes','refunds','support','other']);
const DEFAULTS={minimum_net_margin_percent:20,minimum_session_cushion_cents:50,mux_live_input_cents_per_minute:2.5,realtimekit_export_cents_per_minute:1,realtimekit_participant_cents_per_minute:0.2,mux_delivery_cents_per_viewer_minute:0.08,stripe_percent_fee:2.9,stripe_fixed_fee_cents_per_charge:30,hosted_storage_price_cents_per_2gb:76,hosted_storage_cloudflare_allocation_cents_per_2gb:10};
const monthPattern=/^\d{4}-(0[1-9]|1[0-2])$/;
const round=value=>Math.round((Number(value)||0)*100)/100;
const validMonth=value=>typeof value==='string'&&monthPattern.test(value);
const money=cents=>round(Number(cents||0)/100);
async function settings(db){
 const {results=[]}=await db.prepare('SELECT setting_key,setting_value FROM admin_cost_guard_settings').all();
 const result={...DEFAULTS};
 for(const row of results){const n=Number(row.setting_value);if(Number.isFinite(n))result[row.setting_key]=n}
 return result;
}
async function getReport(db,month){
 if(!validMonth(month))throw new Error('Choose a month in YYYY-MM format.');
 const start=month+'-01',end=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),1)).toISOString().slice(0,10);
 const [entriesResult,paymentsResult,refundsResult,broadcastResult,status,guard]=await Promise.all([
  db.prepare('SELECT id,period_month,category,vendor,description,amount_cents,entry_kind,evidence_ref,created_at FROM admin_cost_entries WHERE period_month=? ORDER BY created_at DESC').bind(month).all(),
  db.prepare("SELECT COALESCE(SUM(CASE WHEN status='succeeded' THEN amount_cents ELSE 0 END),0) AS gross_cents,COUNT(DISTINCT CASE WHEN status='succeeded' THEN payment_reference END) AS successful_charges FROM live_broadcast_payment_events WHERE COALESCE(processed_at,created_at)>=? AND COALESCE(processed_at,created_at)<?").bind(start,end).first(),
  db.prepare("SELECT COALESCE(SUM(amount_cents),0) AS refunded_cents FROM live_broadcast_refunds WHERE status='succeeded' AND updated_at>=? AND updated_at<?").bind(start,end).first(),
  db.prepare("SELECT COALESCE(SUM(CASE WHEN started_at IS NOT NULL AND ended_at IS NOT NULL THEN MAX(0,(julianday(ended_at)-julianday(started_at))*1440) ELSE 0 END),0) AS live_minutes,COUNT(*) AS broadcasts,COALESCE(SUM(CASE WHEN recording_choice IN ('private','public') AND recording_import_status='ready' THEN 1 ELSE 0 END),0) AS saved_recordings FROM live_broadcasts WHERE COALESCE(ended_at,created_at)>=? AND COALESCE(ended_at,created_at)<?").bind(start,end).first(),
  db.prepare('SELECT external_costs_confirmed,confirmed_by,confirmed_at,notes FROM admin_cost_month_status WHERE period_month=?').bind(month).first(),
  settings(db)
 ]);
 const entries=entriesResult.results||[];
 const actualExpenses=entries.filter(x=>x.entry_kind==='expense').reduce((s,x)=>s+Number(x.amount_cents),0);
 const manualRevenue=entries.filter(x=>x.entry_kind==='revenue').reduce((s,x)=>s+Number(x.amount_cents),0);
 const adjustments=entries.filter(x=>x.entry_kind==='adjustment').reduce((s,x)=>s+Number(x.amount_cents),0);
 const stripeGross=Number(paymentsResult?.gross_cents||0),stripeNet=stripeGross-Number(refundsResult?.refunded_cents||0),minutes=Number(broadcastResult?.live_minutes||0),charges=Number(paymentsResult?.successful_charges||0);
 const providerEstimate=minutes*(guard.mux_live_input_cents_per_minute+guard.realtimekit_export_cents_per_minute+guard.realtimekit_participant_cents_per_minute+guard.mux_delivery_cents_per_viewer_minute);
 const stripeEstimate=Math.max(0,stripeGross)*(guard.stripe_percent_fee/100)+charges*guard.stripe_fixed_fee_cents_per_charge;
 const livestreamRevenue=stripeNet;
 const revenue=livestreamRevenue+manualRevenue;
 const estimatedCosts=providerEstimate+stripeEstimate;
 const costs=actualExpenses+estimatedCosts;
 const net=revenue+adjustments-costs;
 const margin=revenue>0?(net/revenue)*100:null;
 const cushionPer30=250-(30*(guard.mux_live_input_cents_per_minute+guard.realtimekit_export_cents_per_minute+guard.realtimekit_participant_cents_per_minute+guard.mux_delivery_cents_per_viewer_minute)+250*guard.stripe_percent_fee/100+guard.stripe_fixed_fee_cents_per_charge);
 const warnings=[];
 if(!status?.external_costs_confirmed)warnings.push('External provider and platform invoices have not been confirmed for this month.');
 if(Number(broadcastResult?.saved_recordings||0)>0&&!entries.some(x=>['r2','other'].includes(x.category)))warnings.push('Recording storage/operations costs may be missing.');
 if(!entries.some(x=>x.category==='workers'||x.category==='d1'))warnings.push('Shared Workers/D1 platform costs have not been allocated to this month.');
 if(!entries.some(x=>x.category==='mux'))warnings.push('Mux delivery/viewer usage is not yet measured automatically; reconcile the Mux invoice.');
 if(!entries.some(x=>x.entry_kind==='revenue'&&/storage|subscription|stripe/i.test(x.description+' '+x.vendor)))warnings.push('Hosted-storage subscription receipts and other non-livestream revenue are not imported as actual payments; enter reconciled Stripe receipts as revenue.');
 if(margin!==null&&margin<guard.minimum_net_margin_percent)warnings.push('Monthly gross margin is below the configured minimum.');
 if(cushionPer30<guard.minimum_session_cushion_cents)warnings.push('Estimated 30-minute livestream cushion is below the configured minimum.');
 return {month,revenue:{livestream_cents:livestreamRevenue,manual_cents:manualRevenue,total_cents:revenue},costs:{manual_cents:actualExpenses,provider_estimate_cents:round(providerEstimate),stripe_estimate_cents:round(stripeEstimate),estimated_cents:round(estimatedCosts),total_cents:round(costs)},adjustments_cents:adjustments,net_cents:round(net),gross_margin_percent:margin===null?null:round(margin),activity:{livestream_minutes:round(minutes),broadcasts:Number(broadcastResult?.broadcasts||0),saved_recordings:Number(broadcastResult?.saved_recordings||0),successful_stripe_charges:charges},livestream_unit_economics:{price_per_30_minutes_cents:250,estimated_provider_cost_per_30_minutes_cents:round(30*(guard.mux_live_input_cents_per_minute+guard.realtimekit_export_cents_per_minute+guard.realtimekit_participant_cents_per_minute)),estimated_stripe_fee_per_30_minutes_cents:round(250*guard.stripe_percent_fee/100+guard.stripe_fixed_fee_cents_per_charge),estimated_cushion_per_30_minutes_cents:round(cushionPer30)},entries,settings:guard,month_status:status||{external_costs_confirmed:0},warnings,confidence:status?.external_costs_confirmed?'Provider invoice confirmation recorded; figures still include estimates.':'Provisional — reconcile provider invoices and shared platform costs before treating the bottom line as final.'};
}
export async function handleAdminCostRoute({request,env,json,body}){
 const url=new URL(request.url),path=url.pathname,db=env.DB;
 if(path==='/api/admin/costs/report'&&request.method==='GET'){
  try{return json(await getReport(db,url.searchParams.get('month')||new Date().toISOString().slice(0,7)))}catch(error){return json({error:error.message||'Could not build cost report.'},400)}
 }
 if(path==='/api/admin/costs/entries'&&request.method==='POST'){
  const d=await body(request),month=String(d.period_month||''),category=String(d.category||''),vendor=String(d.vendor||'').trim(),description=String(d.description||'').trim(),kind=String(d.entry_kind||'expense'),amount=Number(d.amount_cents);
  if(!validMonth(month)||!CATEGORIES.has(category)||!['expense','revenue','adjustment'].includes(kind)||!vendor||vendor.length>100||!description||description.length>500||!Number.isSafeInteger(amount)||amount<0||amount>100000000)return json({error:'Check the month, category, vendor, description, and amount.'},400);
  const id=crypto.randomUUID(),created=new Date().toISOString(),evidence=String(d.evidence_ref||'').trim().slice(0,300)||null;
  await db.prepare('INSERT INTO admin_cost_entries(id,period_month,category,vendor,description,amount_cents,entry_kind,evidence_ref,created_at) VALUES(?,?,?,?,?,?,?,?,?)').bind(id,month,category,vendor,description,amount,kind,evidence,created).run();
  return json({ok:true,id},201);
 }
 if(path.startsWith('/api/admin/costs/entries/')&&request.method==='DELETE'){
  const id=path.split('/').pop();const result=await db.prepare('DELETE FROM admin_cost_entries WHERE id=?').bind(id).run();if(!result.meta?.changes)return json({error:'Cost entry not found.'},404);return json({ok:true});
 }
 if(path==='/api/admin/costs/settings'&&request.method==='POST'){
  const d=await body(request),allowed=Object.keys(DEFAULTS),now=new Date().toISOString(),updates=[];
  for(const key of allowed){if(d[key]===undefined)continue;const value=Number(d[key]);if(!Number.isFinite(value)||value<0||value>100000)return json({error:'Invalid cost guard setting: '+key},400);if(key==='minimum_gross_margin_percent'&&value>100)return json({error:'Minimum margin cannot exceed 100%.'},400);updates.push(db.prepare('INSERT INTO admin_cost_guard_settings(setting_key,setting_value,updated_at) VALUES(?,?,?) ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value,updated_at=excluded.updated_at').bind(key,String(value),now));}
  if(updates.length)await db.batch(updates);return json({ok:true});
 }
 if(path==='/api/admin/costs/confirm'&&request.method==='POST'){
  const d=await body(request),month=String(d.period_month||''),notes=String(d.notes||'').trim().slice(0,1000),confirmed=d.external_costs_confirmed===true;
  if(!validMonth(month))return json({error:'Choose a valid reporting month.'},400);
  await db.prepare('INSERT INTO admin_cost_month_status(period_month,external_costs_confirmed,confirmed_by,confirmed_at,notes,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(period_month) DO UPDATE SET external_costs_confirmed=excluded.external_costs_confirmed,confirmed_by=excluded.confirmed_by,confirmed_at=excluded.confirmed_at,notes=excluded.notes,updated_at=excluded.updated_at').bind(month,confirmed?1:0,confirmed?'admin':null,confirmed?new Date().toISOString():null,notes,new Date().toISOString()).run();
  return json({ok:true});
 }
 return null;
}
