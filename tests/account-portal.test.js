import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../public/account.html", import.meta.url), "utf8");
const script = await readFile(new URL("../public/account-portal.js", import.meta.url), "utf8");

test("Account overview is a compact destination list", () => {
  for (const section of ["overview", "credentials", "circles", "media", "livestreams"]) {
    assert.ok(html.includes("/account.html?section=" + section));
  }
  assert.ok(html.includes('class="account-shortcuts"'));
  assert.ok(script.includes('new URLSearchParams(location.search).get("section")'));
  assert.ok(script.includes('section.hidden=section.dataset.accountPage!==page'));
});

test("Account sections open as focused pages", () => {
  for (const section of ["credentials", "circles", "media", "livestreams"]) {
    assert.ok(html.includes('data-account-page="' + section + '"'));
  }
  assert.ok(html.includes('data-account-page="overview"'));
});
