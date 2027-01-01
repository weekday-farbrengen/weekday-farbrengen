import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../public/media-account.html", import.meta.url), "utf8");
const pageScript = await readFile(new URL("../public/media-account-pages.js", import.meta.url), "utf8");
const navScript = await readFile(new URL("../public/media-account-portal.js", import.meta.url), "utf8");

test("Media pages reuse the unified Account navigation", () => {
  for (const path of ["/account.html?section=overview", "/account.html?section=credentials", "/account.html?section=circles", "/media-account.html?section=recordings", "/account.html?section=livestreams", "/media-account.html?section=billing", "/media-account.html?section=issues"]) {
    assert.ok(html.includes(path), "missing unified account destination: " + path);
  }
  assert.ok(html.includes('<strong>My account</strong>'));
  assert.ok(!html.includes("Hosted media menu"));
  assert.ok(html.includes('id="media-library-panel"'));
  assert.ok(html.includes('id="media-request-panel"'));
});

test("Media library routes isolate panels and preserve sign-in guidance", () => {
  assert.ok(pageScript.includes('library.hidden=page!=="recordings"'));
  assert.ok(pageScript.includes('billing.hidden=page!=="billing"'));
  assert.ok(pageScript.includes('issues.hidden=page!=="issues"'));
  assert.ok(pageScript.includes('support.hidden=page!=="access"'));
  assert.ok(pageScript.includes('location.replace("/media-account.html?section=access")'));
  assert.ok(pageScript.includes('hub.hidden=true'));
  assert.ok(navScript.includes('params.get("section")||"recordings"'));
});
