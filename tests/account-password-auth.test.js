import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
const read=path=>readFile(new URL("../"+path,import.meta.url),"utf8");

test("password credentials are optional for users and administrators and preserve email authentication",async()=>{
 const sql=await read("migrations/0048_username_password_credentials.sql");
 assert.match(sql,/ALTER TABLE user_accounts ADD COLUMN username/);
 assert.match(sql,/ALTER TABLE admin_users ADD COLUMN password_hash/);
 assert.match(sql,/CREATE TABLE account_password_reset_tokens/);
 const auth=await read("src/account-password-auth.js");
 assert.match(auth,/PBKDF2/);
 assert.match(auth,/ITERATIONS=100000/);
 assert.match(auth,/iterations!==ITERATIONS/);
 assert.match(auth,/columns=type==="user"\?"id,email_normalized,status,password_salt,password_hash,password_iterations"/);
 assert.match(auth,/columns=type==="user"\?"id,email_normalized,status,password_salt,password_hash,password_iterations":"id,email_normalized,status,password_salt,password_hash,password_iterations,role"/);
 assert.match(auth,/Password must be 12/);
 assert.match(auth,/accountForRequest/);
 assert.match(auth,/currentAdmin/);
 assert.match(auth,/password-reset\/complete/);
 const worker=await read("src/worker.js");
 assert.match(worker,/handlePasswordAuthRoute/);
 assert.match(worker,/account-password-login/);
 const login=await read("public/login.html");
 assert.match(login,/email sign-in link/i);
 assert.match(login,/password-login-form/);
 const accountPage=await read("public/account.html");
 assert.match(accountPage,/3–24 characters/);
 assert.match(accountPage,/No spaces or other symbols/);
 assert.match(accountPage,/pattern="\[A-Za-z0-9\]\[A-Za-z0-9._-\]\{2,23\}"/);
 const accountScript=await read("public/account-credentials.js");
 assert.match(accountScript,/setCustomValidity/);
 assert.match(accountScript,/only letters, numbers, periods, underscores, and hyphens are allowed/);
 assert.match(accountScript,/error\.incident_id=d\.incident_id/);
 assert.match(accountScript,/Reference: \"\+x\.incident_id/);
 const admin=await read("public/admin-access.html");
 assert.match(admin,/admin-password-form/);
 assert.match(admin,/admin-invite-form/);
 assert.match(admin,/admin-email-login-form/);
});

test("account credential scripts share their page bootstrap without redeclaring globals",async()=>{
 const login=await read("public/login-password.js");
 const account=await read("public/account-credentials.js");
 const admin=await read("public/admin-password.js");
 for(const source of [login,account,admin]){
  assert.match(source,/^\(\(\)=>\{/);
 }
 const home=await read("public/index.html");
 assert.match(home,/id="account-nav-link"/);
 assert.match(home,/account-nav\.js/);
 const nav=await read("public/account-nav.js");
 assert.match(nav,/\/api\/account\/session/);
 assert.match(nav,/Manage My Account/);
});


test("credential enrollment runs through the authenticated Worker route",async()=>{
 const {default:worker}=await import("../src/worker.js");
 const {createOpaqueToken,hashOpaqueToken}=await import("../src/media/foundation.js");
 const token=createOpaqueToken(),tokenHash=await hashOpaqueToken(token);
 const calls=[];
 const db={prepare(sql){return {args:[],bind(...args){this.args=args;return this},async first(){calls.push({sql,args:this.args});if(sql.includes("api_rate_limits"))return {count:1};if(sql.includes("FROM user_sessions s JOIN user_accounts"))return {id:"user-test",email_normalized:"test@example.com"};if(sql.includes("SELECT password_hash FROM user_accounts"))return {password_hash:null};return null},async run(){calls.push({sql,args:this.args});return {meta:{changes:1}}},async all(){return {results:[]}}}}};
 const env={DB:db,ASSETS:{async fetch(){return new Response("not found",{status:404})}}};
 const request=new Request("https://example.test/api/account/credentials",{method:"POST",headers:{"content-type":"application/json","cookie":"__Host-wf_media_session="+token},body:JSON.stringify({username:"test_user",password:"a-long-test-password"})});
 const response=await worker.fetch(request,env);
 assert.equal(response.status,200);
 assert.deepEqual(await response.json(),{ok:true});
 const saved=calls.find(x=>x.sql.includes("UPDATE user_accounts SET username="));
 assert.ok(saved);
 assert.equal(saved.args[3],100000);
});

test("credential enrollment returns a safe incident reference when D1 fails",async()=>{
 const {default:worker}=await import("../src/worker.js");
 const {createOpaqueToken,hashOpaqueToken}=await import("../src/media/foundation.js");
 const token=createOpaqueToken(),tokenHash=await hashOpaqueToken(token);
 const db={prepare(sql){return {args:[],bind(...args){this.args=args;return this},async first(){if(sql.includes("api_rate_limits"))return {count:1};if(sql.includes("FROM user_sessions s JOIN user_accounts"))return {id:"user-test",email_normalized:"test@example.com"};if(sql.includes("SELECT password_hash FROM user_accounts"))return {password_hash:null};return null},async run(){if(sql.includes("UPDATE user_accounts SET username="))throw new Error("simulated D1 failure");return {meta:{changes:1}}}}}};
 const env={DB:db,ASSETS:{async fetch(){return new Response("not found",{status:404})}}};
 const original=console.error;console.error=()=>{};
 try{
  const request=new Request("https://example.test/api/account/credentials",{method:"POST",headers:{"content-type":"application/json","cookie":"__Host-wf_media_session="+token},body:JSON.stringify({username:"test_user",password:"a-long-test-password"})});
  const response=await worker.fetch(request,env);
  const data=await response.json();
  assert.equal(response.status,500);
  assert.equal(data.error,"Server error.");
  assert.match(data.incident_id,/^[0-9a-f-]{36}$/i);
 }finally{console.error=original}
});


test("email-free registration creates a username/password account and signs it in without sending email",async()=>{
 const {handlePasswordAuthRoute}=await import("../src/account-password-auth.js");
 const calls=[];
 const db={prepare(sql){return {args:[],bind(...args){this.args=args;return this},async first(){return null},async run(){calls.push({sql,args:this.args});return {meta:{changes:1}}},async all(){return {results:[]}}}}};
 let emailSent=false;
 const request=new Request("https://example.test/api/account/auth/register-password",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({username:"NewMember_01",password:"a-long-safe-password"})});
 const response=await handlePasswordAuthRoute({request,env:{DB:db},json:(data,status=200,headers={})=>new Response(JSON.stringify(data),{status,headers}),sendEmail:async()=>{emailSent=true;return true}});
 assert.equal(response.status,201);
 assert.equal((await response.json()).ok,true);
 assert.match(response.headers.get("set-cookie")||"",/__Host-wf_media_session=/);
 assert.equal(emailSent,false);
 const account=calls.find(x=>x.sql.includes("INSERT INTO user_accounts"));
 assert.ok(account);
 assert.equal(account.args[1],"newmember_01+"+account.args[0].replace(/-/g,"")+"@no-email.accounts.weekday-farbrengen.invalid");
 assert.equal(account.args.length,8);
});


test("email-free registration session survives the first account-page navigation",async()=>{
 const {default:worker}=await import("../src/worker.js");
 const {hashOpaqueToken}=await import("../src/media/foundation.js");
 let accountId=null,sessionHash=null,sessionExpiry=null,username=null;
 const db={prepare(sql){return {args:[],bind(...args){this.args=args;return this},async first(){
  if(sql.includes("INSERT INTO api_rate_limits"))return {count:1};
  if(sql.includes("FROM user_sessions s JOIN user_accounts"))return this.args[0]===sessionHash&&Date.parse(sessionExpiry)>Date.now()?{id:accountId,email_normalized:null}:null;
  if(sql.includes("SELECT id FROM media_accounts WHERE user_account_id=?"))return null;
  if(sql.includes("SELECT email_normalized,username,email_login_enabled FROM user_accounts WHERE id=?"))return {email_normalized:"first_visit_user+placeholder@no-email.accounts.weekday-farbrengen.invalid",username,email_login_enabled:0};
  return null;
 },async run(){
  if(sql.includes("INSERT INTO user_accounts")){accountId=this.args[0];username=this.args[4]}
  if(sql.includes("INSERT INTO user_sessions")){sessionHash=this.args[0];sessionExpiry=this.args[3]}
  return {meta:{changes:1}};
 },async all(){return {results:[]}}}}};
 const env={DB:db,ASSETS:{async fetch(){return new Response("not found",{status:404})}}};
 const registration=await worker.fetch(new Request("https://example.test/api/account/auth/register-password",{method:"POST",headers:{"content-type":"application/json","cf-connecting-ip":"192.0.2.10"},body:JSON.stringify({username:"first_visit_user",password:"a-long-safe-password"})}),env);
 assert.equal(registration.status,201);
 const setCookie=registration.headers.get("set-cookie");
 assert.match(setCookie,/SameSite=Lax/);
 const token=setCookie.match(/__Host-wf_media_session=([a-f0-9]{64})/i)?.[1];
 assert.ok(token,"registration must issue the session cookie");
 assert.equal(sessionHash,await hashOpaqueToken(token),"the cookie token must match the persisted session hash");
 const dashboard=await worker.fetch(new Request("https://example.test/api/account/dashboard",{headers:{cookie:"__Host-wf_media_session="+token,"cf-connecting-ip":"192.0.2.10"}}),env);
 assert.equal(dashboard.status,200,"the first account dashboard request must authenticate");
 const data=await dashboard.json();
 assert.equal(data.account.username,"first_visit_user");
 assert.equal(data.account.email_login_enabled,false);
});

test("password signup verifies the browser session before navigating to the account page",async()=>{
 const login=await read("public/login.js");
 assert.match(login,/Verifying your sign-in/);
 assert.match(login,/api\("\/api\/account\/session"\)/);
 assert.match(login,/!session\?\.authenticated/);
 assert.match(login,/this browser did not establish a sign-in session/);
 assert.match(login,/location\.replace\("\/account\.html"\)/);
});
