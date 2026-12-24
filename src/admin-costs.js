const CATEGORIES=new Set(['mux','realtimekit','r2','workers','d1','email','stripe','taxes','refunds','support','other']);
const monthPattern=/^\d{4}-(0[1-9]|1[0-2])$/;
const round=value=>Math.round((Number(value)||0)*100)/100;
const validMonth=value=>typeof value==='string'&&monthPattern.test(value);
const REPORTING_TIME_ZONE='America/New_York';
export function currentMonth(now=new Date()){
 const parts=new Intl.DateTimeFormat('en-US',{timeZone:REPORTING_TIME_ZONE,year:'numeric',month:'2-digit'}).formatToParts(now);
 const year=parts.find(x=>x.type==='year')?.value,month=parts.find(x=>x.type==='month')?.value;
 return year+'-'+month;
}
function localMidnightUtc(dateString){
 const [year,month,day]=dateString.split('-').map(Number);
 const target=Date.UTC(year,month-1,day);
 let guess=target;
 const formatter=new Intl.DateTimeFormat('en-US',{timeZone:REPORTING_TIME_ZONE,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
 for(let i=0;i<3;i++){
  const parts=formatter.formatToParts(new Date(guess));
  const get=type=>Number(parts.find(x=>x.type===type)?.value);
  const represented=Date.UTC(get('year'),get('month')-1,get('day'),get('hour'),get('minute'),get('second'));
  const adjusted=target-(represented-guess);
  if(adjusted===guess)break;
  guess=adjusted;
 }
 return new Date(guess).toISOString();
}
export function monthBounds(month){
 if(!validMonth(month))throw new Error('Choose a month in YYYY-MM format.');
 const [year,monthNumber]=month.split('-').map(Number);
 const nextMonth=new Date(Date.UTC(year,monthNumber,1)).toISOString().slice(0,10);
 return {start:localMidnightUtc(month+'-01'),end:localMidnightUtc(nextMonth)};
}
const money=cents=>round(Number(cents||0)/100);
async function getReport(db,month){
 if(!validMonth(month))throw new Error('Choose a month in YYYY-MM format.');
 if(month>currentMonth())throw new Error('Future months are not available in actuals reporting.');
 const {start,end}=monthBounds(month);
 const [entriesResult,paymentsResult,refundsResult,storageReceiptsResult,storageRefundsResult,broadcastResult,status]=await Promise.all([
  db.prepare('SELECT id,period_month,category,vendor,description,amount_cents,entry_kind,evidence_ref,created_at FROM admin_cost_entries WHERE period_month=? ORDER BY created_at DESC').bind(month).all(),
  db.prepare("SELECT COALESCE(SUM(amount_cents),0) AS gross_cents,COUNT(DISTINCT payment_reference) AS successful_charges FROM live_broadcast_payment_events WHERE event_type='payment_intent.succeeded' AND status='succeeded' AND COALESCE(provider_occurred_at,processed_at,created_at)>=? AND COALESCE(provider_occurred_at,processed_at,created_at)<?").bind(start,end).first(),
  db.prepare("SELECT COALESCE(SUM(amount_cents),0) AS refunded_cents FROM live_broadcast_refunds WHERE status='succeeded' AND COALESCE(provider_succeeded_at,updated_at)>=? AND COALESCE(provider_succeeded_at,updated_at)<?").bind(start,end).first(),
  db.prepare("SELECT COALESCE(SUM(amount_paid_cents),0) AS gross_cents,COUNT(*) AS successful_receipts FROM media_storage_receipts WHERE currency='usd' AND paid_at>=? AND paid_at<?").bind(start,end).first(),
  db.prepare("SELECT COALESCE(SUM(amount_cents),0) AS refunded_cents FROM media_storage_refunds WHERE currency='usd' AND status='succeeded' AND status_updated_at>=? AND status_updated_at<?").bind(start,end).first(),
  db.prepare("SELECT COALESCE(SUM(CASE WHEN started_at IS NOT NULL AND ended_at IS NOT NULL THEN MAX(0,(julianday(ended_at)-julianday(started_at))*1440) ELSE 0 END),0) AS live_minutes,COUNT(*) AS broadcasts,COALESCE(SUM(CASE WHEN recording_choice IN ('private','public') AND recording_import_status='ready' THEN 1 ELSE 0 END),0) AS saved_recordings FROM live_broadcasts WHERE COALESCE(ended_at,created_at)>=? AND COALESCE(ended_at,created_at)<?").bind(start,end).first(),
  db.prepare('SELECT external_costs_confirmed,confirmed_by,confirmed_at,notes FROM admin_cost_month_status WHERE period_month=?').bind(month).first()
 ]);
 const entries=entriesResult.results||[];
 const actualExpenses=entries.filter(x=>x.entry_kind==='expense').reduce((s,x)=>s+Number(x.amount_cents),0);
 const manualRevenue=entries.filter(x=>x.entry_kind==='revenue').reduce((s,x)=>s+Number(x.amount_cents),0);
 const adjustments=entries.filter(x=>x.entry_kind==='adjustment').reduce((s,x)=>s+Number(x.amount_cents),0);
 const grossReceipts=Number(paymentsResult?.gross_cents||0),livestreamRefunds=Number(refundsResult?.refunded_cents||0);
 const grossStorageReceipts=Number(storageReceiptsResult?.gross_cents||0),storageRefunds=Number(storageRefundsResult?.refunded_cents||0);
 const livestreamRevenue=grossReceipts-livestreamRefunds,hostedStorageRevenue=grossStorageReceipts-storageRefunds;
 const refunds=livestreamRefunds+storageRefunds,revenue=livestreamRevenue+hostedStorageRevenue+manualRevenue;
 const net=revenue+adjustments-actualExpenses,margin=revenue>0?(net/revenue)*100:null;
 const categories=new Set(entries.filter(x=>x.entry_kind==='expense').map(x=>x.category));
 const warnings=[];
 if(!status?.external_costs_confirmed)warnings.push('Month-end reconciliation is not confirmed. The report includes only recorded actual amounts; missing invoices may make the bottom line incomplete.');
 for(const [category,label] of [['mux','Mux'],['realtimekit','RealtimeKit'],['r2','R2/storage'],['workers','Cloudflare Workers'],['d1','Cloudflare D1'],['email','Email'],['stripe','Stripe processing fees']]){
  if(!categories.has(category))warnings.push('No actual '+label+' expense has been entered for this month. Confirm whether a charge occurred and record the invoice/statement amount if applicable.');
 }
 if(Number(broadcastResult?.saved_recordings||0)>0&&!categories.has('r2'))warnings.push('Saved recordings exist, but no actual R2/storage expense is recorded for this month.');
 if(net<0)warnings.push('Recorded actual expenses exceed recorded revenue for this month.');
 const monthStatus=status||{external_costs_confirmed:0};
 const confidence=monthStatus.external_costs_confirmed?'Recorded actuals — month-end reconciliation marked complete. This is an internal report, not an audited statement.':'Actuals only — provisional until invoices and statements are reconciled. Missing costs are not estimated or silently added.';
 return {month,report_basis:'actuals_only',revenue:{livestream_cents:livestreamRevenue,hosted_storage_cents:hostedStorageRevenue,manual_cents:manualRevenue,total_cents:revenue},costs:{actual_cents:actualExpenses,total_cents:actualExpenses},adjustments_cents:adjustments,net_cents:round(net),net_margin_percent:margin===null?null:round(margin),activity:{livestream_minutes:round(Number(broadcastResult?.live_minutes||0)),broadcasts:Number(broadcastResult?.broadcasts||0),saved_recordings:Number(broadcastResult?.saved_recordings||0),successful_stripe_charges:Number(paymentsResult?.successful_charges||0),successful_hosted_storage_receipts:Number(storageReceiptsResult?.successful_receipts||0),gross_livestream_receipts_cents:grossReceipts,gross_hosted_storage_receipts_cents:grossStorageReceipts,livestream_refunds_cents:livestreamRefunds,hosted_storage_refunds_cents:storageRefunds,refunds_cents:refunds},entries,month_status:monthStatus,warnings,confidence};
}
export async function handleAdminCostRoute({request,env,json,body}){
 const url=new URL(request.url),path=url.pathname,db=env.DB;
 if(path==='/api/admin/costs/report'&&request.method==='GET'){
  try{return json(await getReport(db,url.searchParams.get('month')||currentMonth()))}catch(error){return json({error:error.message||'Could not build cost report.'},400)}
 }
 if(path==='/api/admin/costs/entries'&&request.method==='POST'){
  const d=await body(request),month=String(d.period_month||''),category=String(d.category||''),vendor=String(d.vendor||'').trim(),description=String(d.description||'').trim(),kind=String(d.entry_kind||'expense'),amount=Number(d.amount_cents);
  if(!validMonth(month)||month>currentMonth()||!CATEGORIES.has(category)||!['expense','revenue','adjustment'].includes(kind)||!vendor||vendor.length>100||!description||description.length>500||!Number.isSafeInteger(amount)||amount<0||amount>100000000)return json({error:'Check the month, category, vendor, description, and amount. Future months cannot be entered in actuals reporting.'},400);
  const id=crypto.randomUUID(),created=new Date().toISOString(),evidence=String(d.evidence_ref||'').trim().slice(0,300)||null;
  await db.prepare('INSERT INTO admin_cost_entries(id,period_month,category,vendor,description,amount_cents,entry_kind,evidence_ref,created_at) VALUES(?,?,?,?,?,?,?,?,?)').bind(id,month,category,vendor,description,amount,kind,evidence,created).run();
  return json({ok:true,id},201);
 }
 if(path.startsWith('/api/admin/costs/entries/')&&request.method==='DELETE'){
  const id=path.split('/').pop();const result=await db.prepare('DELETE FROM admin_cost_entries WHERE id=?').bind(id).run();if(!result.meta?.changes)return json({error:'Cost entry not found.'},404);return json({ok:true});
 }
 if(path==='/api/admin/costs/confirm'&&request.method==='POST'){
  const d=await body(request),month=String(d.period_month||''),notes=String(d.notes||'').trim().slice(0,1000),confirmed=d.external_costs_confirmed===true;
  if(!validMonth(month)||month>currentMonth())return json({error:'Choose a current or past reporting month.'},400);
  await db.prepare('INSERT INTO admin_cost_month_status(period_month,external_costs_confirmed,confirmed_by,confirmed_at,notes,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(period_month) DO UPDATE SET external_costs_confirmed=excluded.external_costs_confirmed,confirmed_by=excluded.confirmed_by,confirmed_at=excluded.confirmed_at,notes=excluded.notes,updated_at=excluded.updated_at').bind(month,confirmed?1:0,confirmed?'admin':null,confirmed?new Date().toISOString():null,notes,new Date().toISOString()).run();
  return json({ok:true});
 }
 return null;
}
