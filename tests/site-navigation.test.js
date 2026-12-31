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
    "/record.html", "/media-account.html", "/hachlotos.html", "/resources.html",
    "/blog.html", "/nigunim.html", "/duch.html", "/contact.html",
    "/notification-preferences.html", "/privacy.html", "/terms.html",
    "/#why", "/#structure", "/#find", "/#start", "/#about"
  ]) assert.ok(nav.includes(path), "Missing navigation destination: " + path);
  assert.match(nav, /api\/account\/session/);
  assert.match(nav, /api\/media\/session/);
  assert.match(nav, /api\/admin\/auth\/session/);
  assert.match(nav, /if\(admin\?\.authenticated\)addLink\(section,"Administrator Portal","\/admin-access\.html"\)/);
  assert.match(nav, /if\(media\?\.authenticated\)addLink\(section,"Host a Livestream","\/livestream-host\.html"\)/);
  assert.doesNotMatch(nav, /\["Administrator Portal","\/admin-access\.html"\]/);
  for (const path of ["/manage-circle.html", "/livestream-studio.html", "/livestream-watch.html", "/reset-password.html"]) {
    assert.ok(!nav.includes('"' + path + '"'), "Token/owner-specific page must not be a global destination: " + path);
  }
});

test("hosted media has a responsive section sidebar with working section targets", () => {
  const html = read("media-account.html");
  assert.match(html, /class="account-sidebar media-account-sidebar"/);
  for (const id of ["media-account-overview", "media-request-panel", "media-library-panel", "media-billing-panel", "media-issue-panel"]) {
    assert.match(html, new RegExp('id="' + id + '"'));
    assert.match(html, new RegExp('href="#' + id + '"'));
  }
  assert.match(html, /media-account-portal\.js/);
});

test("customer account has a desktop sidebar and compact mobile navigation", () => {
  const html = read("account.html");
  assert.match(html, /class="account-sidebar"/);
  assert.match(html, /class="account-mobile-nav"/);
  assert.match(html, /account-portal\.js/);
});
