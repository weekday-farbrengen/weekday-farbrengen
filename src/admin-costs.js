import { refundLivestreamPayment } from "./livestream/providers/stripe.js";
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
  db.prepare("SELECT COALESCE(SUM(amount_cents),0) AS refunded_cents FROM ("+
   "SELECT stripe_refund_id,MAX(amount_cents) AS amount_cents,MAX(CASE WHEN status='succeeded' THEN 1 ELSE 0 END) AS succeeded,"+
   "COALESCE(MAX(CASE WHEN is_native=1 AND status='succeeded' THEN refunded_at END),MAX(CASE WHEN is_native=0 AND status='succeeded' THEN refunded_at END)) AS refunded_at FROM ("+
   "SELECT r.stripe_refund_id,r.amount_cents,r.status,COALESCE(r.provider_succeeded_at,r.updated_at) AS refunded_at,1 AS is_native FROM live_broadcast_refunds r "+
   "UNION ALL SELECT r.stripe_refund_id,r.amount_cents,r.status,COALESCE(r.provider_succeeded_at,r.updated_at) AS refunded_at,1 AS is_native FROM live_broadcast_extension_refunds r "+
   "UNION ALL SELECT a.stripe_refund_id,a.amount_cents,a.status,COALESCE(a.provider_succeeded_at,a.updated_at) AS refunded_at,0 AS is_native FROM admin_refund_records a WHERE a.payment_source IN ('livestream_initial','livestream_final')"+
   ") WHERE stripe_refund_id IS NOT NULL GROUP BY stripe_refund_id"+
   ") WHERE succeeded=1 AND refunded_at>=? AND refunded_at<?").bind(start,end).first(),
  db.prepare("SELECT COALESCE(SUM(amount_paid_cents),0) AS gross_cents,COUNT(*) AS successful_receipts FROM media_storage_receipts WHERE currency='usd' AND paid_at>=? AND paid_at<?").bind(start,end).first(),
  db.prepare("SELECT COALESCE(SUM(amount_cents),0) AS refunded_cents FROM ("+
   "SELECT stripe_refund_id,MAX(amount_cents) AS amount_cents,MAX(CASE WHEN status='succeeded' THEN 1 ELSE 0 END) AS succeeded,"+
   "COALESCE(MAX(CASE WHEN is_native=1 AND status='succeeded' THEN refunded_at END),MAX(CASE WHEN is_native=0 AND status='succeeded' THEN refunded_at END)) AS refunded_at FROM ("+
   "SELECT r.stripe_refund_id,r.amount_cents,r.status,r.status_updated_at AS refunded_at,1 AS is_native FROM media_storage_refunds r WHERE r.currency='usd' "+
   "UNION ALL SELECT a.stripe_refund_id,a.amount_cents,a.status,COALESCE(a.provider_succeeded_at,a.updated_at) AS refunded_at,0 AS is_native FROM admin_refund_records a WHERE a.payment_source='hosted_storage' AND a.currency='usd'"+
   ") WHERE stripe_refund_id IS NOT NULL GROUP BY stripe_refund_id"+
   ") WHERE succeeded=1 AND refunded_at>=? AND refunded_at<?").bind(start,end).first(),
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


const REFUND_REASONS=new Set(["unqualified_dispute","service_issue","duplicate_charge","billing_error","goodwill","other"]);
const REFUND_REVIEW_THRESHOLD_CENTS=2000;

async function refundAccountTotal(db,accountId){
 const row=await db.prepare(
  "SELECT COALESCE(SUM(amount_cents),0) AS total_cents FROM ("+
  "SELECT COALESCE(stripe_refund_id,'pending:'||record_id) AS refund_key,MAX(amount_cents) AS amount_cents,"+
  "MAX(CASE WHEN status='succeeded' THEN 1 ELSE 0 END) AS succeeded FROM ("+
  "SELECT r.stripe_refund_id AS stripe_refund_id,r.stripe_refund_id AS record_id,r.amount_cents,r.status,r.payment_reference,b.account_id "+
  "FROM live_broadcast_refunds r JOIN live_broadcasts b ON b.id=r.broadcast_id "+
  "UNION ALL "+
  "SELECT r.stripe_refund_id AS stripe_refund_id,r.stripe_refund_id AS record_id,r.amount_cents,r.status,r.payment_reference,r.account_id "+
  "FROM live_broadcast_extension_refunds r "+
  "UNION ALL "+
  "SELECT r.stripe_refund_id AS stripe_refund_id,r.stripe_refund_id AS record_id,r.amount_cents,r.status,s.payment_intent_id AS payment_reference,s.account_id "+
  "FROM media_storage_refunds r JOIN media_storage_receipts s ON s.stripe_invoice_id=r.stripe_invoice_id "+
  "UNION ALL "+
  "SELECT stripe_refund_id,id AS record_id,amount_cents,status,payment_reference,account_id FROM admin_refund_records"+
  ") WHERE account_id=? GROUP BY COALESCE(stripe_refund_id,'pending:'||record_id)"+
  ") WHERE succeeded=1"
 ).bind(accountId).first();
 return Number(row?.total_cents||0);
}

async function paymentSuccessfullyRefundedAmount(db,accountId,paymentReference){
 const row=await db.prepare(
  "SELECT COALESCE(SUM(amount_cents),0) AS total_cents FROM ("+
  "SELECT COALESCE(stripe_refund_id,'pending:'||record_id) AS refund_key,MAX(amount_cents) AS amount_cents,"+
  "MAX(CASE WHEN status='succeeded' THEN 1 ELSE 0 END) AS succeeded FROM ("+
  "SELECT r.stripe_refund_id AS stripe_refund_id,r.stripe_refund_id AS record_id,r.amount_cents,r.status,r.payment_reference,b.account_id "+
  "FROM live_broadcast_refunds r JOIN live_broadcasts b ON b.id=r.broadcast_id "+
  "UNION ALL "+
  "SELECT r.stripe_refund_id AS stripe_refund_id,r.stripe_refund_id AS record_id,r.amount_cents,r.status,r.payment_reference,r.account_id "+
  "FROM live_broadcast_extension_refunds r "+
  "UNION ALL "+
  "SELECT r.stripe_refund_id AS stripe_refund_id,r.stripe_refund_id AS record_id,r.amount_cents,r.status,s.payment_intent_id AS payment_reference,s.account_id "+
  "FROM media_storage_refunds r JOIN media_storage_receipts s ON s.stripe_invoice_id=r.stripe_invoice_id "+
  "UNION ALL "+
  "SELECT stripe_refund_id,id AS record_id,amount_cents,status,payment_reference,account_id FROM admin_refund_records"+
  ") WHERE account_id=? AND payment_reference=? GROUP BY COALESCE(stripe_refund_id,'pending:'||record_id)"+
  ") WHERE succeeded=1"
 ).bind(accountId,paymentReference).first();
 return Number(row?.total_cents||0);
}

async function paymentRefundedAmount(db,accountId,paymentReference){
 const row=await db.prepare(
  "SELECT COALESCE(SUM(amount_cents),0) AS total_cents FROM ("+
  "SELECT COALESCE(stripe_refund_id,'pending:'||record_id) AS refund_key,MAX(amount_cents) AS amount_cents FROM ("+
  "SELECT r.stripe_refund_id AS stripe_refund_id,r.stripe_refund_id AS record_id,r.amount_cents,r.status,r.payment_reference,b.account_id "+
  "FROM live_broadcast_refunds r JOIN live_broadcasts b ON b.id=r.broadcast_id "+
  "UNION ALL "+
  "SELECT r.stripe_refund_id AS stripe_refund_id,r.stripe_refund_id AS record_id,r.amount_cents,r.status,r.payment_reference,r.account_id "+
  "FROM live_broadcast_extension_refunds r "+
  "UNION ALL "+
  "SELECT r.stripe_refund_id AS stripe_refund_id,r.stripe_refund_id AS record_id,r.amount_cents,r.status,s.payment_intent_id AS payment_reference,s.account_id "+
  "FROM media_storage_refunds r JOIN media_storage_receipts s ON s.stripe_invoice_id=r.stripe_invoice_id "+
  "UNION ALL "+
  "SELECT stripe_refund_id,id AS record_id,amount_cents,status,payment_reference,account_id FROM admin_refund_records"+
  ") WHERE account_id=? AND payment_reference=? AND status IN ('pending','requires_action','succeeded') "+
  "GROUP BY COALESCE(stripe_refund_id,'pending:'||record_id))"
 ).bind(accountId,paymentReference).first();
 return Number(row?.total_cents||0);
}

async function refundHistoryForAccount(db,accountId){
 const [admin,live,storage,extensions]=await Promise.all([
  db.prepare("SELECT id,stripe_refund_id,account_email_snapshot,payment_reference,payment_source,payment_source_id,original_amount_cents,amount_cents,currency,reason,reason_details,admin_actor,status,failure_reason,created_at,updated_at,provider_succeeded_at FROM admin_refund_records WHERE account_id=? ORDER BY created_at DESC LIMIT 100").bind(accountId).all(),
  db.prepare("SELECT r.stripe_refund_id,r.payment_reference,r.payment_stage AS payment_source,r.broadcast_id AS payment_source_id,CASE WHEN r.payment_stage='initial' THEN b.initial_payment_cents ELSE b.final_payment_cents END AS original_amount_cents,r.amount_cents,r.currency,r.status,r.failure_reason,r.created_at,r.updated_at,r.provider_succeeded_at FROM live_broadcast_refunds r JOIN live_broadcasts b ON b.id=r.broadcast_id WHERE b.account_id=? AND NOT EXISTS (SELECT 1 FROM admin_refund_records a WHERE a.stripe_refund_id=r.stripe_refund_id) ORDER BY r.created_at DESC LIMIT 100").bind(accountId).all(),
  db.prepare("SELECT r.stripe_refund_id,s.payment_intent_id AS payment_reference,'hosted_storage' AS payment_source,s.stripe_invoice_id AS payment_source_id,s.amount_paid_cents AS original_amount_cents,r.amount_cents,r.currency,r.status,NULL AS failure_reason,r.refund_created_at AS created_at,r.status_updated_at AS updated_at,NULL AS provider_succeeded_at FROM media_storage_refunds r JOIN media_storage_receipts s ON s.stripe_invoice_id=r.stripe_invoice_id WHERE s.account_id=? AND NOT EXISTS (SELECT 1 FROM admin_refund_records a WHERE a.stripe_refund_id=r.stripe_refund_id) ORDER BY r.refund_created_at DESC LIMIT 100").bind(accountId).all(),
  db.prepare("SELECT r.stripe_refund_id,r.payment_reference,'livestream_extension' AS payment_source,r.broadcast_id AS payment_source_id,e.extension_price_cents AS original_amount_cents,r.amount_cents,r.currency,r.status,r.failure_reason,r.created_at,r.updated_at,r.provider_succeeded_at FROM live_broadcast_extension_refunds r JOIN live_broadcast_extensions e ON e.id=r.extension_id WHERE r.account_id=? AND NOT EXISTS (SELECT 1 FROM admin_refund_records a WHERE a.stripe_refund_id=r.stripe_refund_id) ORDER BY r.created_at DESC LIMIT 100").bind(accountId).all()
 ]);
 return [...(admin.results||[]),...(live.results||[]),...(storage.results||[]),...(extensions.results||[])].sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at))).slice(0,200);
}

async function getAccountPayments(db,accountId){
 const rows=await db.prepare(
  "SELECT * FROM ("+
  "SELECT b.account_id,b.id AS payment_source_id,'livestream_initial' AS payment_source,b.initial_payment_ref AS payment_reference,"+
  "b.initial_payment_cents AS original_amount_cents,b.initial_payment_status AS payment_status,b.created_at AS paid_at,'Livestream initial payment' AS description "+
  "FROM live_broadcasts b WHERE b.account_id=? AND b.payment_provider='stripe' AND b.initial_payment_ref IS NOT NULL "+
  "UNION ALL "+
  "SELECT b.account_id,b.id AS payment_source_id,'livestream_final' AS payment_source,b.final_payment_ref AS payment_reference,"+
  "b.final_payment_cents AS original_amount_cents,b.final_payment_status AS payment_status,b.updated_at AS paid_at,'Livestream final balance' AS description "+
  "FROM live_broadcasts b WHERE b.account_id=? AND b.payment_provider='stripe' AND b.final_payment_ref IS NOT NULL AND b.final_payment_cents>0 "+
  "UNION ALL "+
  "SELECT s.account_id,s.stripe_invoice_id AS payment_source_id,'hosted_storage' AS payment_source,s.payment_intent_id AS payment_reference,"+
  "s.amount_paid_cents AS original_amount_cents,'succeeded' AS payment_status,s.paid_at,'Hosted storage subscription' AS description "+
  "FROM media_storage_receipts s WHERE s.account_id=? AND s.payment_intent_id IS NOT NULL"+
  ") ORDER BY paid_at DESC LIMIT 100"
 ).bind(accountId,accountId,accountId).all();
 const payments=[];
 for(const p of rows.results||[]){
  const refunded=await paymentRefundedAmount(db,accountId,p.payment_reference);
  const original=Number(p.original_amount_cents||0);
  payments.push({...p,original_amount_cents:original,refunded_amount_cents:refunded,remaining_refundable_cents:Math.max(0,original-refunded),can_refund:p.payment_status==='succeeded'&&original>refunded});
 }
 return payments;
}

async function getRefundAccount(db,account){
 const [total,history,payments]=await Promise.all([
  refundAccountTotal(db,account.id),refundHistoryForAccount(db,account.id),getAccountPayments(db,account.id)
 ]);
 return {...account,successful_refunds_cents:total,review_threshold_cents:REFUND_REVIEW_THRESHOLD_CENTS,requires_review:total>REFUND_REVIEW_THRESHOLD_CENTS,account_functioning_normally:true,refund_history:history,payments};
}

async function issueOrRetryAdminRefund({db,env,record,now}){
 const refund=await refundLivestreamPayment({
  env,paymentIntentId:record.payment_reference,amountCents:Number(record.amount_cents),
  idempotencyKey:record.idempotency_key,
  metadata:{admin_refund_record_id:record.id,admin_refund_reason:record.reason||'admin_review'}
 });
 if(refund.amountCents!==Number(record.amount_cents)||refund.currency!=='usd')throw new Error('Stripe refund amount or currency did not match the recorded admin request.');
 const status=refund.status==='succeeded'?'succeeded':refund.status==='failed'||refund.status==='canceled'?'failed':'pending';
 const failureReason=refund.failureReason||(refund.status==='canceled'?'Stripe canceled the refund.':null);
 const succeededAt=status==='succeeded'?now:null;
 await db.prepare(
  "UPDATE admin_refund_records SET stripe_refund_id=COALESCE(stripe_refund_id,?),status=?,failure_reason=?,updated_at=?,provider_succeeded_at=COALESCE(provider_succeeded_at,?) WHERE id=?"
 ).bind(refund.refundId,status,failureReason,now,succeededAt,record.id).run();
 if(status==='succeeded'&&record.payment_source!=='hosted_storage'){
  const total=await paymentSuccessfullyRefundedAmount(db,record.account_id,record.payment_reference);
  if(total>=Number(record.original_amount_cents)){
   if(record.payment_source==='livestream_initial'){
    await db.prepare("UPDATE live_broadcasts SET initial_payment_status='refunded',updated_at=? WHERE id=? AND account_id=? AND initial_payment_ref=? AND initial_payment_status<>'refunded'")
     .bind(now,record.payment_source_id,record.account_id,record.payment_reference).run();
   }else if(record.payment_source==='livestream_final'){
    await db.prepare("UPDATE live_broadcasts SET final_payment_status='refunded',final_payment_requires_action=0,updated_at=? WHERE id=? AND account_id=? AND final_payment_ref=? AND final_payment_status<>'refunded'")
     .bind(now,record.payment_source_id,record.account_id,record.payment_reference).run();
   }
  }
 }
 return {refund_id:refund.refundId,status,amount_cents:refund.amountCents};
}


async function handleAdminRefundRoutes({request,env,json,body}){
 const url=new URL(request.url),path=url.pathname,db=env.DB;
 if(path==='/api/admin/refunds/review'&&request.method==='GET'){
  const found=await db.prepare(
   "SELECT a.id,a.email_normalized,a.status FROM media_accounts a JOIN ("+
   "SELECT account_id FROM ("+
   "SELECT account_id,COALESCE(stripe_refund_id,'pending:'||record_id) AS refund_key,MAX(amount_cents) AS amount_cents,"+
   "MAX(CASE WHEN status='succeeded' THEN 1 ELSE 0 END) AS succeeded FROM ("+
   "SELECT b.account_id,r.stripe_refund_id,r.stripe_refund_id AS record_id,r.amount_cents,r.status FROM live_broadcast_refunds r JOIN live_broadcasts b ON b.id=r.broadcast_id "+
   "UNION ALL SELECT r.account_id,r.stripe_refund_id,r.stripe_refund_id AS record_id,r.amount_cents,r.status FROM live_broadcast_extension_refunds r "+
   "UNION ALL SELECT s.account_id,r.stripe_refund_id,r.stripe_refund_id AS record_id,r.amount_cents,r.status FROM media_storage_refunds r JOIN media_storage_receipts s ON s.stripe_invoice_id=r.stripe_invoice_id "+
   "UNION ALL SELECT account_id,stripe_refund_id,id AS record_id,amount_cents,status FROM admin_refund_records"+
   ") GROUP BY account_id,COALESCE(stripe_refund_id,'pending:'||record_id)) WHERE succeeded=1 "+
   "GROUP BY account_id HAVING SUM(amount_cents)>2000"+
   ") totals ON totals.account_id=a.id ORDER BY a.email_normalized LIMIT 100"
  ).all();
  const accounts=[];
  for(const account of found.results||[])accounts.push(await getRefundAccount(db,account));
  return json({accounts,threshold_cents:REFUND_REVIEW_THRESHOLD_CENTS});
 }
 if(path==='/api/admin/refunds/review'&&request.method==='GET'){
  const found=await db.prepare(
   "SELECT a.id,a.email_normalized,a.status FROM media_accounts a JOIN ("+
   "SELECT account_id FROM ("+
   "SELECT account_id,COALESCE(stripe_refund_id,'pending:'||record_id) AS refund_key,MAX(amount_cents) AS amount_cents,"+
   "MAX(CASE WHEN status='succeeded' THEN 1 ELSE 0 END) AS succeeded FROM ("+
   "SELECT b.account_id,r.stripe_refund_id,r.stripe_refund_id AS record_id,r.amount_cents,r.status FROM live_broadcast_refunds r JOIN live_broadcasts b ON b.id=r.broadcast_id "+
   "UNION ALL SELECT r.account_id,r.stripe_refund_id,r.stripe_refund_id AS record_id,r.amount_cents,r.status FROM live_broadcast_extension_refunds r "+
   "UNION ALL SELECT s.account_id,r.stripe_refund_id,r.stripe_refund_id AS record_id,r.amount_cents,r.status FROM media_storage_refunds r JOIN media_storage_receipts s ON s.stripe_invoice_id=r.stripe_invoice_id "+
   "UNION ALL SELECT account_id,stripe_refund_id,id AS record_id,amount_cents,status FROM admin_refund_records"+
   ") GROUP BY account_id,COALESCE(stripe_refund_id,'pending:'||record_id)) WHERE succeeded=1 "+
   "GROUP BY account_id HAVING SUM(amount_cents)>2000"+
   ") totals ON totals.account_id=a.id ORDER BY a.email_normalized LIMIT 100"
  ).all();
  const accounts=[];
  for(const account of found.results||[])accounts.push(await getRefundAccount(db,account));
  return json({accounts,threshold_cents:REFUND_REVIEW_THRESHOLD_CENTS});
 }
 if(path==='/api/admin/refunds/accounts'&&request.method==='GET'){
  const q=String(url.searchParams.get('q')||'').trim().toLowerCase();
  if(q.length<2||q.length>254)return json({error:'Enter at least two characters of an account email or account ID.'},400);
  const found=await db.prepare("SELECT id,email_normalized,status FROM media_accounts WHERE email_normalized LIKE ? OR id=? ORDER BY email_normalized LIMIT 20").bind('%'+q+'%',q).all();
  const accounts=[];
  for(const account of found.results||[])accounts.push(await getRefundAccount(db,account));
  return json({accounts});
 }
 if(path==='/api/admin/refunds'&&request.method==='POST'){
  const d=await body(request),accountId=String(d.account_id||''),paymentReference=String(d.payment_reference||'');
  const amount=Number(d.amount_cents),reason=String(d.reason||''),details=String(d.reason_details||'').trim();
  const idempotencyKey=String(d.idempotency_key||'');
  const validAccount=/^[A-Za-z0-9_-]{8,128}$/.test(accountId);
  const validPayment=/^pi_[A-Za-z0-9_]{8,128}$/.test(paymentReference);
  if(!validAccount||!validPayment||!Number.isSafeInteger(amount)||amount<1||amount>99_999_999||
     !REFUND_REASONS.has(reason)||details.length<1||details.length>2000||
     !/^admin_refund:[0-9a-f-]{36}$/i.test(idempotencyKey)){
   return json({error:'Choose a valid account, payment, refund amount, reason, and supporting notes.'},400);
  }
  if(reason==='unqualified_dispute'&&details.length<20){
   return json({error:'For an unqualified dispute, enter at least 20 characters explaining the review and why the dispute was considered unqualified.'},400);
  }
  const account=await db.prepare("SELECT id,email_normalized,status FROM media_accounts WHERE id=?").bind(accountId).first();
  if(!account)return json({error:'Account not found.'},404);
  const existing=await db.prepare("SELECT id,account_id,payment_reference,amount_cents,reason,reason_details,status,stripe_refund_id FROM admin_refund_records WHERE idempotency_key=?").bind(idempotencyKey).first();
  if(existing){
   if(existing.account_id!==accountId||existing.payment_reference!==paymentReference||Number(existing.amount_cents)!==amount||existing.reason!==reason||existing.reason_details!==details)return json({error:'This refund request key was already used for different details.'},409);
   if(existing.status==='succeeded')return json({ok:true,refund_id:existing.stripe_refund_id,status:'succeeded',amount_cents:amount,duplicate_request:true});
   if(existing.status==='failed')return json({error:'This refund request was already declined by Stripe. Start a new reviewed request if another attempt is intended.'},409);
   return json({ok:true,refund_id:existing.stripe_refund_id,status:'pending',refund_record_id:existing.id,duplicate_request:true},202);
  }
  const payment=await db.prepare(
   "SELECT * FROM ("+
   "SELECT b.account_id,b.id AS payment_source_id,'livestream_initial' AS payment_source,b.initial_payment_ref AS payment_reference,b.initial_payment_cents AS original_amount_cents,b.initial_payment_status AS payment_status "+
   "FROM live_broadcasts b WHERE b.account_id=? AND b.initial_payment_ref=? "+
   "UNION ALL SELECT b.account_id,b.id AS payment_source_id,'livestream_final' AS payment_source,b.final_payment_ref AS payment_reference,b.final_payment_cents AS original_amount_cents,b.final_payment_status AS payment_status "+
   "FROM live_broadcasts b WHERE b.account_id=? AND b.final_payment_ref=? "+
   "UNION ALL SELECT s.account_id,s.stripe_invoice_id AS payment_source_id,'hosted_storage' AS payment_source,s.payment_intent_id AS payment_reference,s.amount_paid_cents AS original_amount_cents,'succeeded' AS payment_status "+
   "FROM media_storage_receipts s WHERE s.account_id=? AND s.payment_intent_id=?"+
   ") LIMIT 1"
  ).bind(accountId,paymentReference,accountId,paymentReference,accountId,paymentReference).first();
  if(!payment||payment.payment_status!=='succeeded')return json({error:'This account does not have a successfully paid, refundable payment matching that reference.'},409);
  const alreadyRefunded=await paymentRefundedAmount(db,accountId,paymentReference);
  const remaining=Number(payment.original_amount_cents)-alreadyRefunded;
  if(amount>remaining||remaining<1)return json({error:'Refund exceeds the remaining refundable balance.'},409);
  const id=crypto.randomUUID(),now=new Date().toISOString();
  try{
   await db.prepare(
    "INSERT INTO admin_refund_records(id,stripe_refund_id,idempotency_key,account_id,account_email_snapshot,payment_reference,payment_source,payment_source_id,original_amount_cents,amount_cents,currency,reason,reason_details,admin_actor,status,failure_reason,created_at,updated_at,provider_succeeded_at) "+
    "VALUES(?,NULL,?,?,?,?,?,?,?,?, 'usd',?,?,?,'pending',NULL,?,?,NULL)"
   ).bind(id,idempotencyKey,account.id,account.email_normalized,paymentReference,payment.payment_source,payment.payment_source_id,
     Number(payment.original_amount_cents),amount,reason,details,String(env.ADMIN_EMAIL||'admin').trim().slice(0,128)||'admin',now,now).run();
  }catch(error){
   if(String(error?.message||'').includes('Refund exceeds'))return json({error:'The remaining refundable balance changed while this request was being submitted. Refresh the account and try again.'},409);
   throw error;
  }
  try{
   const result=await issueOrRetryAdminRefund({db,env,record:{id,idempotency_key:idempotencyKey,payment_reference:paymentReference,amount_cents:amount,reason,account_id:account.id,payment_source:payment.payment_source,payment_source_id:payment.payment_source_id,original_amount_cents:Number(payment.original_amount_cents)},now:new Date().toISOString()});
   const updated=await getRefundAccount(db,account);
   return json({ok:true,...result,account:updated},201);
  }catch(error){
   const requestStatus=Number.isInteger(error?.status)&&error.status>=400?'failed':'pending';
   await db.prepare("UPDATE admin_refund_records SET status=?,failure_reason=?,updated_at=? WHERE id=? AND status='pending'")
    .bind(requestStatus,String(error?.message||'Stripe refund request could not be confirmed.').slice(0,240),new Date().toISOString(),id).run();
   return json({error:requestStatus==='pending'?'Refund result is not yet confirmed. The request is safely recorded and can be retried without creating a duplicate.':'Stripe did not accept the refund request.',refund_record_id:id,refund_status:requestStatus},requestStatus==='pending'?202:502);
  }
 }
 if(path.startsWith('/api/admin/refunds/')&&path.endsWith('/retry')&&request.method==='POST'){
  const id=path.split('/').slice(-2,-1)[0];
  const record=await db.prepare("SELECT * FROM admin_refund_records WHERE id=?").bind(id).first();
  if(!record)return json({error:'Refund record not found.'},404);
  if(record.status==='succeeded')return json({error:'This refund is already confirmed as successful.'},409);
  if(record.status==='failed')return json({error:'This refund was declined by Stripe. Create a new reviewed refund if another attempt is intended.'},409);
  try{
   const result=await issueOrRetryAdminRefund({db,env,record,now:new Date().toISOString()});
   return json({ok:true,...result});
  }catch(error){
   await db.prepare("UPDATE admin_refund_records SET failure_reason=?,updated_at=? WHERE id=? AND status='pending'")
    .bind(String(error?.message||'Stripe refund request could not be confirmed.').slice(0,240),new Date().toISOString(),id).run();
   return json({error:'Refund result is still unconfirmed. Retry later; the same Stripe idempotency key will be reused.',refund_record_id:id},202);
  }
 }
 return null;
}

export async function handleAdminCostRoute({request,env,json,body}){
 const url=new URL(request.url),path=url.pathname,db=env.DB;
 const refundResponse=await handleAdminRefundRoutes({request,env,json,body});if(refundResponse)return refundResponse;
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
