import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const html=await readFile(new URL("../public/media-account.html",import.meta.url),"utf8");
const pageScript=await readFile(new URL("../public/media-account-pages.js",import.meta.url),"utf8");
const navScript=await readFile(new URL("../public/media-account-portal.js",import.meta.url),"utf8");
const mediaScript=await readFile(new URL("../public/media-account.js",import.meta.url),"utf8");
test("Media pages reuse the unified Account navigation",()=>{
 for(const path of ["/account.html?section=overview","/account.html?section=credentials","/account.html?section=circles","/media-account.html?section=recordings","/account.html?section=livestreams","/media-account.html?section=billing","/media-account.html?section=issues"])assert.ok(html.includes(path),"missing "+path);
 assert.ok(html.includes("<strong>My account</strong>"));assert.ok(!html.includes("Hosted media menu"));
 for(const id of ["media-library-panel","media-request-panel","media-billing-panel","media-issue-panel"])assert.ok(html.includes('id="'+id+'"'));
 assert.ok(!html.includes('id="media-category-hub"'));
 assert.ok(!html.includes("<h3>Host a livestream</h3>"));
});
test("Media destinations isolate their own panel and preserve safe sign-in routing",()=>{
 for(const expression of ['library.hidden=page!=="recordings"','billing.hidden=page!=="billing"','issues.hidden=page!=="issues"','support.hidden=page!=="access"','location.replace("/media-account.html?section=access")'])assert.ok(pageScript.includes(expression),expression);
 assert.ok(navScript.includes('params.get("section")||"recordings"'));
 assert.ok(mediaScript.includes('Navigation is rendered by the shared Account shell'));
 assert.ok(!mediaScript.includes('getElementById("media-menu").addEventListener'));
});
