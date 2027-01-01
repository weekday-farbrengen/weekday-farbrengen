import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = join(root, "public");
const htmlFiles = readdirSync(publicDir).filter(name => name.endsWith(".html"));
const read = name => readFileSync(join(publicDir, name), "utf8");

test("every public-facing page uses the shared navigation; administrator sign-in stays separate", () => {
  assert.ok(htmlFiles.length >= 20);
  for (const name of htmlFiles) {
    if (name === "admin-access.html") {
      assert.doesNotMatch(read(name), /site-nav\.js/);
    } else {
      assert.match(read(name), /src="\/site-nav\.js"/, name + " is missing shared navigation");
    }
  }
});

test("shared navigation exposes the complete public site map and omits token-specific destinations", () => {
  const nav = readFileSync(join(publicDir, "site-nav.js"), "utf8");
  for (const path of [
    "/all-farbrengens.html", "/map.html", "/livestream.html", "/create-circle.html",
    "/record.html", "/public-media.html", "/media-account.html", "/hachlotos.html", "/resources.html",
    "/blog.html", "/nigunim.html", "/duch.html", "/contact.html",
    "/notification-preferences.html", "/privacy.html", "/terms.html"
  ]) assert.ok(nav.includes(path), "Missing navigation destination: " + path);
  assert.match(nav, /api\/account\/session/);
  assert.match(nav, /api\/media\/session/);
  assert.match(nav, /api\/admin\/auth\/session/);
  assert.match(nav, /if\(admin\?\.authenticated\)addLink\(section,"Administrator Portal","\/admin-access\.html"\)/);
  assert.match(nav, /if\(media\?\.authenticated\)addLink\(section,"Host a Livestream","\/livestream-host\.html"\)/);
  assert.match(nav, /const normalizePath=value=>/);
  assert.ok(nav.includes("if(normalizePath(path)===current"));
  assert.ok(nav.includes('["Public Media","/public-media.html"]'));
  assert.ok(!nav.includes('["Media library","/media-account.html?section=recordings"]'));
  for (const label of ["Explore", "Participate", "Learn", "Help"]) assert.ok(nav.includes('title:"' + label + '"'));
  assert.ok(nav.includes('h.textContent="Account"'));
  assert.doesNotMatch(nav, /\/#(why|structure|find|start|about)/);
  assert.doesNotMatch(nav, /if\(group\.title==="Take part"\)\{addLink\(section,"Host a Livestream"/);
  assert.doesNotMatch(nav, /\["Administrator Portal","\/admin-access\.html"\]/);
  for (const path of ["/manage-circle.html", "/livestream-studio.html", "/livestream-watch.html", "/reset-password.html"]) {
    assert.ok(!nav.includes('"' + path + '"'), "Token/owner-specific page must not be a global destination: " + path);
  }
});

test("media pages reuse the unified responsive Account sidebar", () => {
  const html = read("media-account.html");
  assert.match(html, /class="account-sidebar media-account-sidebar"/);
  assert.match(html, /<strong>My account<\/strong>/);
  for (const path of ["/account.html?section=overview", "/account.html?section=credentials", "/account.html?section=circles", "/media-account.html?section=recordings", "/account.html?section=livestreams", "/media-account.html?section=billing", "/media-account.html?section=issues"]) {
    assert.ok(html.includes(path), "Missing unified Account destination: " + path);
  }
  for (const id of ["media-library-hero", "media-library-panel", "media-billing-panel", "media-issue-panel"]) {
    assert.match(html, new RegExp('id="' + id + '"'));
  }
  assert.match(html, /media-account-pages\.js/);
  assert.doesNotMatch(html, /media-account-portal\.js/);
  assert.match(html, /class="account-mobile-nav media-account-mobile-nav"/);
  assert.doesNotMatch(html, /Hosted media menu/);
});

test("customer account has a desktop sidebar and compact mobile navigation", () => {
  const html = read("account.html");
  assert.match(html, /class="account-sidebar"/);
  assert.match(html, /class="account-mobile-nav"/);
  assert.match(html, /account-portal\.js/);
  assert.ok(html.includes("My circles"));
  assert.ok(html.includes("Livestream activity"));
  assert.ok(html.includes("/media-account.html?section=recordings"));
});

test("account, circle, media, livestream, and administrator data endpoints enforce authorization", () => {
  const worker = readFileSync(join(root, "src", "worker.js"), "utf8");
  const account = readFileSync(join(root, "src", "account-auth.js"), "utf8");
  const media = readFileSync(join(root, "src", "media", "uploads.js"), "utf8");
  const live = readFileSync(join(root, "src", "livestream", "routes.js"), "utf8");
  const content = readFileSync(join(root, "src", "content.js"), "utf8");
  assert.match(worker, /if\(u\.pathname\.startsWith\('\/api\/admin\/'\)\)\{if\(!await admin\(req,env\)\)return json\(\{error:'Admin authorization required\.'\},401\)/);
  assert.match(worker, /async function admin\(req,env\)\{const session=await currentAdmin\(req,env\)/);
  assert.match(worker, /owner_account_id=\?'/);
  assert.match(account, /if\(path==="\/api\/account\/dashboard"&&request\.method==="GET"\)\{\s*const account=await currentUser\(request,env\);if\(!account\)return json\(\{error:"Sign in to view your account\."\},401\)/);
  assert.match(media, /const account = await authenticatedAccount\(request, env, nowIso\);\s*if \(!account\) return json\(\{ error: "Sign in to your hosted media account first\." \}, 401\)/);
  assert.match(live, /const account = needsAccount \? await authenticatedAccount\(request, env, nowIso\) : null;/);
  assert.match(content, /if\(!await isAdmin\(req,env\)\)return json\(\{error:'Admin authorization required\.'\},401\)/);
});
