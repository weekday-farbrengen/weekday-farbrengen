import { SESSION_COOKIE_NAME, hashOpaqueToken } from "./foundation.js";

const CATEGORIES = new Set([
  "account_access","billing_payment","refund","uploads_storage",
  "livestream_recording","playback_download","privacy_security",
  "technical_problem","other"
]);
const CATEGORY_LABELS = {
  account_access:"Account access or sign-in",
  billing_payment:"Billing or payment",
  refund:"Refund",
  uploads_storage:"Uploads or storage",
  livestream_recording:"Livestream or recording",
  playback_download:"Playback or download",
  privacy_security:"Privacy or security",
  technical_problem:"Technical problem",
  other:"Other"
};
function readCookie(request,name){
  for(const part of String(request.headers.get("cookie")||"").split(";")){
    const index=part.indexOf("=");
    if(index>=0&&part.slice(0,index).trim()===name)return part.slice(index+1).trim();
  }
  return "";
}
async function authenticatedAccount(request,env,nowIso){
  const token=readCookie(request,SESSION_COOKIE_NAME);
  if(!/^[a-f0-9]{64}$/i.test(token))return null;
  const tokenHash=await hashOpaqueToken(token);
  return env.DB.prepare(
    "SELECT a.id,a.email_normalized FROM media_sessions s JOIN media_accounts a ON a.id=s.account_id "+
    "WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>? AND a.status='active'"
  ).bind(tokenHash,nowIso).first();
}
async function readJson(request){
  const type=String(request.headers.get("content-type")||"").split(";")[0].trim().toLowerCase();
  if(type!=="application/json")return {error:415};
  const declared=Number(request.headers.get("content-length")||0);
  if(declared>8192)return {error:413};
  const raw=await request.text();
  if(new TextEncoder().encode(raw).byteLength>8192)return {error:413};
  try{return {data:JSON.parse(raw)}}catch{return {error:400}}
}
export async function handleMediaAccountIssueRoute({request,env,json,notifyAdmin=async()=>{},sendEmail=async()=>{}}){
  const url=new URL(request.url);
  if(url.pathname!=="/api/media/issues"||!["GET","POST"].includes(request.method))return null;
  const nowIso=new Date().toISOString();
  const account=await authenticatedAccount(request,env,nowIso);
  if(!account)return json({error:"Sign in to your hosted media account first."},401);
  if(request.method==="GET"){
    const rows=await env.DB.prepare(
      "SELECT id,category,notes,status,created_at,updated_at,resolved_at FROM media_account_issues "+
      "WHERE account_id=? ORDER BY created_at DESC LIMIT 50"
    ).bind(account.id).all();
    return json({issues:rows.results||[],categories:Object.entries(CATEGORY_LABELS).map(([value,label])=>({value,label}))});
  }
  const parsed=await readJson(request);
  if(parsed.error)return json({error:parsed.error===415?"Send this request as JSON.":parsed.error===413?"Request too large.":"Invalid JSON."},parsed.error);
  const category=String(parsed.data?.category||"");
  const notes=typeof parsed.data?.notes==="string"?parsed.data.notes.trim():"";
  if(!CATEGORIES.has(category))return json({error:"Choose an issue type from the list."},400);
  if(notes.length<10||notes.length>4000)return json({error:"Please describe the issue in 10–4,000 characters."},400);
  const pending=await env.DB.prepare(
    "SELECT id FROM media_account_issues WHERE account_id=? AND status IN ('open','in_progress') ORDER BY created_at DESC LIMIT 1"
  ).bind(account.id).first();
  if(pending)return json({error:"You already have an issue request being reviewed. You can follow its status below before submitting another."},409);
  const id=crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO media_account_issues(id,account_id,account_email_snapshot,category,notes,status,created_at,updated_at) "+
    "VALUES(?,?,?,?,?,'open',?,?)"
  ).bind(id,account.id,account.email_normalized,category,notes,nowIso,nowIso).run();
  await env.DB.prepare(
    "INSERT INTO media_audit_log(id,account_id,actor_type,actor_id,action,target_type,target_id,outcome,metadata_json,created_at) "+
    "VALUES(?,?,'account',?,'account.issue.created','account_issue',?,'success',?,?)"
  ).bind(crypto.randomUUID(),account.id,account.id,id,JSON.stringify({category}),nowIso).run();
  const label=CATEGORY_LABELS[category];
  try{await notifyAdmin(env,"account_issue","Account issue request: "+label,
    "Account: "+account.email_normalized+"\nCategory: "+label+"\nIssue ID: "+id+"\nSubmitted: "+nowIso+"\n\n"+notes)}catch{}
  try{await sendEmail(env,account.email_normalized,"We received your Weekday Farbrengen issue request",
    "We received your issue request ("+label+"). It is now in the administrator review queue. You can sign in to your account portal to check its status.\n\nYour request ID: "+id+"\n\nWeekday Farbrengen")}catch{}
  return json({ok:true,issue:{id,category,notes,status:"open",created_at:nowIso,updated_at:nowIso}},201);
}
export async function handleAdminMediaAccountIssueRoute({request,env,json,body,sendEmail=async()=>{}}){
  const url=new URL(request.url);
  if(url.pathname==="/api/admin/media/issues"&&request.method==="GET"){
    const rows=await env.DB.prepare(
      "SELECT id,account_id,account_email_snapshot,category,notes,status,created_at,updated_at,resolved_at "+
      "FROM media_account_issues ORDER BY CASE status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END,created_at DESC LIMIT 200"
    ).all();
    return json({issues:rows.results||[]});
  }
  const match=url.pathname.match(/^\/api\/admin\/media\/issues\/([0-9a-f-]{36})$/i);
  if(!match||request.method!=="POST")return null;
  const data=await body(request);
  if(!["open","in_progress","resolved"].includes(data?.status))return json({error:"Choose open, in progress, or resolved."},400);
  const issue=await env.DB.prepare(
    "SELECT id,account_id,account_email_snapshot,status FROM media_account_issues WHERE id=?"
  ).bind(match[1]).first();
  if(!issue)return json({error:"Issue request not found."},404);
  const nowIso=new Date().toISOString();
  const result=await env.DB.prepare(
    "UPDATE media_account_issues SET status=?,updated_at=?,resolved_at=? WHERE id=?"
  ).bind(data.status,nowIso,data.status==="resolved"?nowIso:null,issue.id).run();
  if(!result.meta?.changes)return json({error:"Issue request could not be updated."},409);
  await env.DB.prepare(
    "INSERT INTO media_audit_log(id,account_id,actor_type,actor_id,action,target_type,target_id,outcome,metadata_json,created_at) "+
    "VALUES(?,?,'admin','admin',?,'account_issue',?,'success',?,?)"
  ).bind(crypto.randomUUID(),issue.account_id,"account.issue."+data.status,issue.id,JSON.stringify({previousStatus:issue.status}),nowIso).run();
  try{
    await sendEmail(env,issue.account_email_snapshot,"Your Weekday Farbrengen issue request was updated",
      "Your issue request ("+issue.id+") is now marked: "+data.status.replace("_"," ")+". Sign in to your account portal to see its status.\n\nWeekday Farbrengen");
  }catch{}
  return json({ok:true,status:data.status});
}
