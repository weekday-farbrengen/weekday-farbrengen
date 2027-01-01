import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const html=await readFile(new URL("../public/account.html",import.meta.url),"utf8");
const script=await readFile(new URL("../public/account-portal.js",import.meta.url),"utf8");
test("Account navigation exposes one complete set of destinations",()=>{
 for(const path of ["/account.html?section=overview","/account.html?section=credentials","/account.html?section=circles","/media-account.html?section=recordings","/account.html?section=livestreams","/media-account.html?section=billing","/media-account.html?section=issues"])assert.ok(html.includes(path),"missing "+path);
 assert.ok(html.includes('class="account-shortcuts"'));
 assert.ok(script.includes('new URLSearchParams(location.search).get("section")'));
 assert.ok(script.includes('section.hidden=section.dataset.accountPage!==page'));
 assert.ok(!html.includes('id="account-media-section"'));
});
test("Account pages contain only account-owned content",()=>{
 for(const section of ["overview","credentials","circles","livestreams"])assert.ok(html.includes('data-account-page="'+section+'"'));
 assert.ok(!html.includes('data-account-page="media"'));
 assert.ok(html.includes('id="account-logout"'));
});

test("hosted media consent stays in a two-column checkbox and text layout", async () => {
 const css = await readFile(new URL("../public/account-portal.css", import.meta.url), "utf8");
 assert.match(css, /\.account-media-access \.account-media-consent\{display:grid;grid-template-columns:20px minmax\(0,1fr\)/);
 assert.match(css, /\.account-media-access \.account-media-consent input\[type=checkbox\]\{display:block;width:18px;height:18px/);
});
