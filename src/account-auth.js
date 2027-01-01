import {createOpaqueToken,hashOpaqueToken,normalizeAccountEmail} from "./media/foundation.js";

const USER_COOKIE="__Host-wf_media_session";
const ADMIN_COOKIE="__Host-wf_admin_session";
const USER_TTL=30*24*60*60;
const ADMIN_TTL=12*60*60;
const TOKEN_TTL=10*60;
const readCookie=(req,name)=>String(req.headers.get("cookie")||"").split(";").map(x=>x.trim()).find(x=>x.startsWith(name+"="))?.slice(name.length+1)||"";
const cookie=(name,token,age)=>name+"="+token+"; Path=/; Max-Age="+age+"; Secure; HttpOnly; SameSite=Strict";
const clear=name=>name+"=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict";
const validToken=x=>typeof x==="string"&&/^[a-f0-9]{64}$/i.test(x);
const nowIso=()=>new Date().toISOString();
async function readJson(request){
 const type=String(request.headers.get("content-type")||"").split(";")[0].trim().toLowerCase();
 if(type!=="application/json")throw new Error("Send this request as JSON.");
 const declared=Number(request.headers.get("content-length")||0);if(declared>4096)throw new Error("Request body is too large.");
 const raw=await request.text();if(new TextEncoder().encode(raw).byteLength>4096)throw new Error("Request body is too large.");
 try{return JSON.parse(raw)}catch{throw new Error("Invalid JSON.")}
}
const response=(json,data,status=200,headers={})=>json(data,status,headers);

async function currentUser(req,env){
 const token=readCookie(req,USER_COOKIE);if(!validToken(token))return null;
 const hash=await hashOpaqueToken(token),now=nowIso();
 const row=await env.DB.prepare("SELECT a.id,CASE WHEN a.email_login_enabled=1 THEN a.email_normalized ELSE NULL END AS email_normalized FROM user_sessions s JOIN user_accounts a ON a.id=s.account_id WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>? AND a.status='active'").bind(hash,now).first();
 if(row)await env.DB.prepare("UPDATE user_sessions SET last_seen_at=? WHERE token_hash=? AND revoked_at IS NULL").bind(now,hash).run();
 return row||null;
}
export async function currentAdmin(req,env){
 const token=readCookie(req,ADMIN_COOKIE);if(!validToken(token))return null;
 const hash=await hashOpaqueToken(token),now=nowIso();
 const row=await env.DB.prepare("SELECT a.id,a.email_normalized,a.role FROM admin_sessions s JOIN admin_users a ON a.id=s.admin_id WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>? AND a.status='active'").bind(hash,now).first();
 if(row)await env.DB.prepare("UPDATE admin_sessions SET last_seen_at=? WHERE token_hash=? AND revoked_at IS NULL").bind(now,hash).run();
 return row||null;
}
async function issueSession(env,table,idColumn,id,ttl){
 const token=createOpaqueToken(),hash=await hashOpaqueToken(token),now=nowIso(),expires=new Date(Date.now()+ttl*1000).toISOString();
 await env.DB.prepare("INSERT INTO "+table+"(token_hash,"+idColumn+",created_at,expires_at,last_seen_at) VALUES(?,?,?,?,?)").bind(hash,id,now,expires,now).run();
 return {token,expires};
}
async function sendLogin(env,email,origin,sendEmail,kind){
 const now=nowIso(),token=createOpaqueToken(),hash=await hashOpaqueToken(token),expires=new Date(Date.now()+TOKEN_TTL*1000).toISOString();
 
 if(kind==="user"){
  await env.DB.batch([
   env.DB.prepare("DELETE FROM user_auth_tokens WHERE email_normalized=? AND consumed_at IS NULL").bind(email),
   env.DB.prepare("INSERT INTO user_auth_tokens(token_hash,email_normalized,created_at,expires_at) VALUES(?,?,?,?)").bind(hash,email,now,expires)
  ]);
 } else {
  await env.DB.prepare("UPDATE admin_invites SET revoked_at=? WHERE email_normalized=? AND accepted_at IS NULL AND revoked_at IS NULL").bind(now,email).run();
 }
 const link=new URL(kind==="admin"?"/admin-access.html":"/login.html",origin);
 link.hash=(kind==="admin"?"invite=":"token=")+encodeURIComponent(token);
 const sent=await sendEmail(env,email,kind==="admin"?"Your Weekday Farbrengen administrator invitation":"Your Weekday Farbrengen sign-in link",
  (kind==="admin"?"You have been invited to administer Weekday Farbrengen.":"Use this one-time link to sign in to your Weekday Farbrengen account.")+"\n\n"+link.toString()+"\n\nThis link expires in 10 minutes and can only be used once. If you did not request it, ignore this email.");
 if(!sent&&kind==="user")await env.DB.prepare("DELETE FROM user_auth_tokens WHERE token_hash=?").bind(hash).run();
 return !!sent;
}
async function bootstrapOwner(req,env){
 const configured=String(env.ADMIN_TOKEN||"").trim(),auth=String(req.headers.get("authorization")||"");
 if(!configured||!auth.startsWith("Bearer "))return null;
 const a=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(configured)));
 const b=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(auth.slice(7))));
 let diff=0;for(let i=0;i<a.length;i++)diff|=a[i]^b[i];if(diff)return null;
 const email=normalizeAccountEmail(env.ADMIN_EMAIL);if(!email)return null;
 const now=nowIso(),id=crypto.randomUUID();
 await env.DB.prepare("INSERT OR IGNORE INTO admin_users(id,email_normalized,role,status,created_at,updated_at) VALUES(?,?,'owner','active',?,?)").bind(id,email,now,now).run();
 const owner=await env.DB.prepare("SELECT id,email_normalized,role FROM admin_users WHERE email_normalized=? AND status='active'").bind(email).first();
 if(owner)await env.DB.prepare("INSERT INTO admin_audit_log(id,actor_admin_id,action,subject_email,details,created_at) VALUES(?,?,'owner_session_created',?,'Owner authenticated with bootstrap credential.',?)").bind(crypto.randomUUID(),owner.id,email,now).run();
 return owner||null;
}
export async function handleAccountAuthRoute({request,env,json,sendEmail}){
 const url=new URL(request.url),path=url.pathname,now=nowIso();
 if(path==="/api/account/auth/request"&&request.method==="POST"){
  let data;try{data=await readJson(request)}catch(error){return json({error:error.message},400)}
  const email=normalizeAccountEmail(data?.email);if(!email)return json({error:"Enter a valid email address."},400);
  const id=crypto.randomUUID();
  await env.DB.prepare("INSERT OR IGNORE INTO user_accounts(id,email_normalized,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(id,email,now,now).run();
  const account=await env.DB.prepare("SELECT status FROM user_accounts WHERE email_normalized=?").bind(email).first();
  if(account?.status==="active"&&account.email_login_enabled!==0)await sendLogin(env,email,url.origin,sendEmail,"user");
  return json({ok:true,message:"If this address can receive a sign-in link, an email will arrive shortly."});
 }
 if(path==="/api/account/auth/complete"&&request.method==="POST"){
  let data;try{data=await readJson(request)}catch(error){return json({error:error.message},400)}
  if(!validToken(data?.token))return json({error:"This sign-in link is invalid or expired."},400);
  const hash=await hashOpaqueToken(data.token),row=await env.DB.prepare("SELECT email_normalized FROM user_auth_tokens WHERE token_hash=? AND consumed_at IS NULL AND expires_at>?").bind(hash,now).first();
  if(!row)return json({error:"This sign-in link is invalid, expired, or already used."},401);
  const account=await env.DB.prepare("SELECT id,status FROM user_accounts WHERE email_normalized=?").bind(row.email_normalized).first();
  if(!account||account.status!=="active")return json({error:"This account is unavailable."},403);
  const issued=await issueSession(env,"user_sessions","account_id",account.id,USER_TTL);
  const used=await env.DB.prepare("UPDATE user_auth_tokens SET consumed_at=? WHERE token_hash=? AND consumed_at IS NULL AND expires_at>?").bind(now,hash,now).run();
  if(!used.meta?.changes){await env.DB.prepare("DELETE FROM user_sessions WHERE token_hash=?").bind(await hashOpaqueToken(issued.token)).run();return json({error:"This sign-in link was already used."},401)}
  await env.DB.batch([
   env.DB.prepare("UPDATE user_accounts SET email_verified_at=COALESCE(email_verified_at,?),updated_at=? WHERE id=?").bind(now,now,account.id),
   env.DB.prepare("UPDATE media_accounts SET user_account_id=? WHERE email_normalized=? AND user_account_id IS NULL").bind(account.id,row.email_normalized),
   env.DB.prepare("UPDATE circles SET owner_account_id=? WHERE lower(trim(host_email))=? AND owner_account_id IS NULL").bind(account.id,row.email_normalized)
  ]);
  const linkedMedia=await env.DB.prepare("SELECT id FROM media_accounts WHERE user_account_id=? AND status='active'").bind(account.id).first();
  if(linkedMedia)await env.DB.prepare("INSERT OR IGNORE INTO media_sessions(token_hash,account_id,created_at,expires_at,last_seen_at) VALUES(?,?,?,?,?)").bind(await hashOpaqueToken(issued.token),linkedMedia.id,now,issued.expires,now).run();
  return json({ok:true,account:{email:row.email_normalized,expires_at:issued.expires}},200,{"set-cookie":cookie(USER_COOKIE,issued.token,USER_TTL)});
 }
 if(path==="/api/account/dashboard"&&request.method==="GET"){
  const account=await currentUser(request,env);if(!account)return json({error:"Sign in to view your account."},401);
  const circles=await env.DB.prepare("SELECT id,name,day,time,cadence,status,first_date,end_date,created_at FROM circles WHERE owner_account_id=? ORDER BY created_at DESC").bind(account.id).all();
  const media=await env.DB.prepare("SELECT id FROM media_accounts WHERE user_account_id=? AND status='active'").bind(account.id).first();
  let mediaItems=[],broadcasts=[];
  if(media){
   const items=await env.DB.prepare("SELECT id,display_name,content_type,size_bytes,visibility,status,created_at FROM media_items WHERE account_id=? ORDER BY created_at DESC LIMIT 100").bind(media.id).all();
   mediaItems=items.results||[];
   const live=await env.DB.prepare("SELECT id,circle_id,visibility,recording_choice,status,created_at,scheduled_start_at FROM live_broadcasts WHERE account_id=? ORDER BY created_at DESC LIMIT 100").bind(media.id).all();
   broadcasts=live.results||[];
  }
  const identity=await env.DB.prepare("SELECT email_normalized,username,email_login_enabled FROM user_accounts WHERE id=?").bind(account.id).first();
  return json({account:{email:identity?.email_login_enabled===0?null:account.email_normalized,username:identity?.username||null,email_login_enabled:identity?.email_login_enabled!==0},circles:circles.results||[],media_enabled:!!media,media_items:mediaItems,broadcasts});
 }
 if(path==="/api/account/session"&&request.method==="GET"){
  const account=await currentUser(request,env);return json(account?{authenticated:true,account:{email:account.email_normalized}}:{authenticated:false});
 }
 if(path==="/api/account/auth/logout"&&request.method==="POST"){
  const token=readCookie(request,USER_COOKIE);if(validToken(token)){const hash=await hashOpaqueToken(token);await env.DB.batch([env.DB.prepare("UPDATE user_sessions SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL").bind(now,hash),env.DB.prepare("UPDATE media_sessions SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL").bind(now,hash)]);}
  return json({ok:true},200,{"set-cookie":clear(USER_COOKIE)});
 }
 if(path==="/api/admin/auth/bootstrap"&&request.method==="POST"){
  const owner=await bootstrapOwner(request,env);if(!owner)return json({error:"Administrator bootstrap failed."},401);
  const issued=await issueSession(env,"admin_sessions","admin_id",owner.id,ADMIN_TTL);
  await env.DB.prepare("UPDATE admin_users SET last_login_at=?,updated_at=? WHERE id=?").bind(now,now,owner.id).run();
  return json({ok:true,admin:{email:owner.email_normalized,role:owner.role}},200,{"set-cookie":cookie(ADMIN_COOKIE,issued.token,ADMIN_TTL)});
 }
 if(path==="/api/admin/auth/session"&&request.method==="GET"){
  const admin=await currentAdmin(request,env);return json(admin?{authenticated:true,admin:{email:admin.email_normalized,role:admin.role}}:{authenticated:false});
 }
 if(path==="/api/admin/auth/logout"&&request.method==="POST"){
  const token=readCookie(request,ADMIN_COOKIE);if(validToken(token))await env.DB.prepare("UPDATE admin_sessions SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL").bind(now,await hashOpaqueToken(token)).run();
  return json({ok:true},200,{"set-cookie":clear(ADMIN_COOKIE)});
 }
 if(path==="/api/admin/invites"&&request.method==="POST"){
  const actor=await currentAdmin(request,env);if(!actor||actor.role!=="owner")return json({error:"Only the site owner can invite administrators."},403);
  let data;try{data=await readJson(request)}catch(error){return json({error:error.message},400)}
  const email=normalizeAccountEmail(data?.email),role=data?.role;
  if(!email||role!=="admin")return json({error:"Enter a valid email and administrator role."},400);
  const existing=await env.DB.prepare("SELECT id,status FROM admin_users WHERE email_normalized=?").bind(email).first();
  if(existing?.status==="active"||existing?.role==="owner")return json({error:"That email already has administrator access."},409);
  const token=createOpaqueToken(),hash=await hashOpaqueToken(token),id=crypto.randomUUID(),expires=new Date(Date.now()+7*24*60*60*1000).toISOString();
  await env.DB.prepare("INSERT INTO admin_invites(id,email_normalized,role,token_hash,invited_by,created_at,expires_at) VALUES(?,?,?,?,?,?,?)").bind(id,email,role,hash,actor.id,now,expires).run();
  await env.DB.prepare("INSERT INTO admin_audit_log(id,actor_admin_id,action,subject_email,details,created_at) VALUES(?,?,'invite_created',?,?,?)").bind(crypto.randomUUID(),actor.id,email,"Role: "+role,now).run();
  const link=new URL("/admin-access.html",url.origin);link.hash="invite="+encodeURIComponent(token);
  const sent=await sendEmail(env,email,"Weekday Farbrengen administrator invitation","You have been invited as a "+role+" for Weekday Farbrengen. Accept the invitation within 7 days:\n\n"+link.toString()+"\n\nIf you were not expecting this invitation, ignore this email.");
  if(!sent){await env.DB.prepare("UPDATE admin_invites SET revoked_at=? WHERE id=?").bind(now,id).run();return json({error:"Invitation email could not be sent. No access was granted."},503)}
  return json({ok:true,message:"Administrator invitation sent."},201);
 }
 if(path==="/api/admin/auth/accept"&&request.method==="POST"){
  let data;try{data=await readJson(request)}catch(error){return json({error:error.message},400)}
  if(!validToken(data?.token))return json({error:"This invitation is invalid or expired."},400);
  const hash=await hashOpaqueToken(data.token),invite=await env.DB.prepare("SELECT id,email_normalized,role,invited_by FROM admin_invites WHERE token_hash=? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>?").bind(hash,now).first();
  if(!invite)return json({error:"This invitation is invalid, expired, or already used."},401);
  const id=crypto.randomUUID();
  await env.DB.batch([
   env.DB.prepare("INSERT INTO admin_users(id,email_normalized,role,status,invited_by,created_at,updated_at) SELECT ?,email_normalized,role,'active',invited_by,?,? FROM admin_invites WHERE id=? AND accepted_at IS NULL AND revoked_at IS NULL ON CONFLICT(email_normalized) DO UPDATE SET role=excluded.role,status='active',invited_by=excluded.invited_by,updated_at=excluded.updated_at WHERE admin_users.role<>'owner'").bind(id,now,now,invite.id),
   env.DB.prepare("UPDATE admin_invites SET accepted_at=? WHERE id=? AND accepted_at IS NULL AND revoked_at IS NULL").bind(now,invite.id)
  ]);
  const admin=await env.DB.prepare("SELECT id,email_normalized,role FROM admin_users WHERE email_normalized=? AND status='active'").bind(invite.email_normalized).first();
  if(!admin)return json({error:"Invitation could not be accepted."},409);
  await env.DB.prepare("INSERT INTO admin_audit_log(id,actor_admin_id,action,subject_email,details,created_at) VALUES(?,?,'invite_accepted',?,'Administrator invitation accepted.',?)").bind(crypto.randomUUID(),invite.invited_by,admin.email_normalized,now).run();
  const issued=await issueSession(env,"admin_sessions","admin_id",admin.id,ADMIN_TTL);
  await env.DB.prepare("UPDATE admin_users SET last_login_at=?,updated_at=? WHERE id=?").bind(now,now,admin.id).run();
  return json({ok:true,admin:{email:admin.email_normalized,role:admin.role}},200,{"set-cookie":cookie(ADMIN_COOKIE,issued.token,ADMIN_TTL)});
 }
 if(path==="/api/admin/users"&&request.method==="GET"){
  const actor=await currentAdmin(request,env);if(!actor||actor.role!=="owner")return json({error:"Only the site owner can manage administrators."},403);
  const users=await env.DB.prepare("SELECT id,email_normalized,role,status,created_at,last_login_at FROM admin_users ORDER BY created_at").all();
  const invites=await env.DB.prepare("SELECT id,email_normalized,role,created_at,expires_at FROM admin_invites WHERE accepted_at IS NULL AND revoked_at IS NULL AND expires_at>? ORDER BY created_at DESC").bind(now).all();
  return json({users:users.results||[],invites:invites.results||[]});
 }
 if(path.startsWith("/api/admin/users/")&&path.endsWith("/revoke")&&request.method==="POST"){
  const actor=await currentAdmin(request,env);if(!actor||actor.role!=="owner")return json({error:"Only the site owner can revoke administrators."},403);
  const id=path.slice("/api/admin/users/".length,-"/revoke".length);
  if(!id||id===actor.id)return json({error:"You cannot revoke your own owner access."},400);
  const subject=await env.DB.prepare("SELECT email_normalized FROM admin_users WHERE id=? AND role<>'owner'").bind(id).first();
  if(!subject)return json({error:"Administrator not found."},404);
  await env.DB.batch([
   env.DB.prepare("UPDATE admin_users SET status='revoked',updated_at=? WHERE id=? AND role<>'owner'").bind(now,id),
   env.DB.prepare("UPDATE admin_sessions SET revoked_at=? WHERE admin_id=? AND revoked_at IS NULL").bind(now,id),
   env.DB.prepare("INSERT INTO admin_audit_log(id,actor_admin_id,action,subject_email,details,created_at) VALUES(?,?,'admin_revoked',?,'Administrator access and sessions revoked.',?)").bind(crypto.randomUUID(),actor.id,subject.email_normalized,now)
  ]);
  return json({ok:true});
 }
 return null;
}
export async function accountForRequest(request,env){return currentUser(request,env)}
