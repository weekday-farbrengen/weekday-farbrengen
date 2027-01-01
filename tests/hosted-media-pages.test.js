import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const html=await readFile(new URL("../public/media-account.html",import.meta.url),"utf8");
const account=await readFile(new URL("../public/account.html",import.meta.url),"utf8");
const pageScript=await readFile(new URL("../public/media-account-pages.js",import.meta.url),"utf8");
const mediaScript=await readFile(new URL("../public/media-account.js",import.meta.url),"utf8");
test("Media pages reuse the unified Account navigation and account sign-in",()=>{
 for(const path of ["/account.html?section=overview","/account.html?section=credentials","/account.html?section=circles","/media-account.html?section=recordings","/account.html?section=livestreams","/media-account.html?section=billing","/media-account.html?section=issues"])assert.ok(html.includes(path),"missing "+path);
 assert.ok(html.includes("<strong>My account</strong>"));assert.ok(!html.includes("Hosted media menu"));
 for(const id of ["media-library-panel","media-billing-panel","media-issue-panel"])assert.ok(html.includes('id="'+id+'"'));
 assert.ok(!html.includes('id="media-category-hub"'));assert.ok(!html.includes('id="media-request-panel"'));
 assert.ok(account.includes('id="account-media-access-form"'));
});
test("Media destinations isolate their own panel and route guests to Account security",()=>{
 for(const expression of ['library.hidden=page!=="recordings"','billing.hidden=page!=="billing"','issues.hidden=page!=="issues"'])assert.ok(pageScript.includes(expression),expression);
 assert.ok(mediaScript.includes('location.replace("/account.html?section=credentials&return=media")'));
 assert.ok(mediaScript.includes('api("/api/media/auth/complete"'));
 assert.ok(mediaScript.includes('loadLibrary()'));
 assert.ok(!mediaScript.includes('getElementById("media-menu")'));
});
