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
 assert.match(auth,/ITERATIONS=310000/);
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
