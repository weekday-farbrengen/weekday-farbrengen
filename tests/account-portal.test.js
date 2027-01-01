import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../public/account.html", import.meta.url), "utf8");
const script = await readFile(new URL("../public/account-portal.js", import.meta.url), "utf8");

test("Account navigation is the single destination list for account and media tasks", () => {
  for (const path of ["/account.html?section=overview", "/account.html?section=credentials", "/account.html?section=circles", "/media-account.html?section=recordings", "/account.html?section=livestreams", "/media-account.html?section=billing", "/media-account.html?section=issues"]) {
    assert.ok(html.includes(path), "missing navigation destination: " + path);
  }
  assert.ok(html.includes('class="account-shortcuts"'));
  assert.ok(script.includes('new URLSearchParams(location.search).get("section")'));
  assert.ok(script.includes('section.hidden=section.dataset.accountPage!==page'));
  assert.ok(html.includes("Media library"));
  assert.ok(html.includes("Help &amp; support"));
});

test("Account sections open as focused pages", () => {
  for (const section of ["credentials", "circles", "media", "livestreams"]) {
    assert.ok(html.includes('data-account-page="' + section + '"'));
  }
  assert.ok(html.includes('data-account-page="overview"'));
});
