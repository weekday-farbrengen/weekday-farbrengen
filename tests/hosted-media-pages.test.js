import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../public/media-account.html", import.meta.url), "utf8");
const pageScript = await readFile(new URL("../public/media-account-pages.js", import.meta.url), "utf8");
const navScript = await readFile(new URL("../public/media-account-portal.js", import.meta.url), "utf8");

test("Hosted Media navigation opens dedicated page routes", () => {
  for (const section of ["overview", "access", "recordings", "billing", "issues"]) {
    assert.ok(html.includes("media-account.html?section=" + section));
    assert.ok(navScript.includes("data-media-page"));
  }
  assert.ok(html.includes("media-account-pages.js"));
  assert.ok(pageScript.includes('location.replace("/media-account.html?section=access")'));
});

test("Hosted Media page routes isolate feature panels and sign-in guidance", () => {
  assert.ok(pageScript.includes('library.hidden=page!=="recordings"'));
  assert.ok(pageScript.includes('billing.hidden=page!=="billing"'));
  assert.ok(pageScript.includes('issues.hidden=page!=="issues"'));
  assert.ok(pageScript.includes('document.querySelector(".media-account-content .record-support")'));
  assert.ok(pageScript.includes('support.hidden=page!=="access"'));
  assert.ok(pageScript.includes('showAccountSummary=page==="overview"||page==="access"'));
  assert.ok(pageScript.includes("element.hidden=!showAccountSummary"));
});
