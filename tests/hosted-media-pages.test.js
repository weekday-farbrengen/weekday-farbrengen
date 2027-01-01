import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../public/media-account.html", import.meta.url), "utf8");
const pageScript = await readFile(new URL("../public/media-account-pages.js", import.meta.url), "utf8");
const navScript = await readFile(new URL("../public/media-account-portal.js", import.meta.url), "utf8");

test("Hosted Media navigation opens dedicated page routes", () => {
  for (const section of ["overview", "access", "recordings", "billing", "issues"]) {
    assert.match(html, new RegExp('media-account\\.html\\?section=' + section));
    assert.match(navScript, new RegExp('data-media-page'));
  }
  assert.match(html, /media-account-pages\\.js/);
  assert.match(pageScript, /location\\.replace\\("\\/media-account\\.html\\?section=access"\\)/);
});

test("Hosted Media page routes isolate feature panels and sign-in guidance", () => {
  assert.match(pageScript, /library\\.hidden=page!=="recordings"/);
  assert.match(pageScript, /billing\\.hidden=page!=="billing"/);
  assert.match(pageScript, /issues\\.hidden=page!=="issues"/);
  assert.match(pageScript, /document\\.querySelector\\("\\.media-account-content \\.record-support"\\)/);
  assert.match(pageScript, /support\\.hidden=page!=="access"/);
  assert.match(pageScript, /showAccountSummary=page==="overview"\\|\\|page==="access"/);
  assert.match(pageScript, /element\\.hidden=!showAccountSummary/);
});
