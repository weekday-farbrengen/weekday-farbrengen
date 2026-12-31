import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../public/livestream-host.js", import.meta.url), "utf8");
const directorySource = await readFile(new URL("../public/all-farbrengens.js", import.meta.url), "utf8");
const studioSource = await readFile(new URL("../public/livestream-studio.js", import.meta.url), "utf8");

test("initial and final bank authentication can run without a mounted Payment Element", () => {
  assert.ok(source.includes('(!stripeElements&&currentPaymentNeedsCard)'));
  assert.ok(source.includes('?await stripeClient.handleNextAction({clientSecret:currentPaymentClientSecret})'));
  assert.ok(source.includes('item.initialPaymentRequiresAction'));
});

test("already-processing and already-succeeded final payments wait for webhook confirmation without another charge", () => {
  assert.match(source, /data\.status==="succeeded"\|\|data\.status==="processing"/);
  assert.match(source, /await waitForPaymentConfirmation\(currentPaymentBroadcastId,currentPaymentStage\)/);
  assert.match(source, /form\.classList\.add\("hidden"\)/);
});

test("scheduled public livestreams appear on their associated circle cards without exposing a watch link before going live", () => {
  assert.ok(directorySource.includes("upcomingByCircle=new Map()"));
  assert.ok(directorySource.includes("for(const stream of live.upcoming||[])"));
  assert.ok(directorySource.includes("UPCOMING LIVESTREAM"));
  assert.ok(directorySource.includes("The host will start manually."));
  assert.ok(directorySource.includes("upcomingByCircle.get(c.id).map(s=>'<p class=\"map-note\">"));
});

test("initial livestream checkout button is hidden until the server confirms payment readiness", () => {
  assert.match(source, /if\(item\.paymentAvailable\)/);
  assert.match(source, /Paid checkout is not available yet\. Your draft has not been charged and no broadcast has started\./);
  assert.match(source, /Initial payment at checkout: /);
});

test("livestream review summarizes the selected setup and only mentions recording storage when recording is enabled", () => {
  assert.match(source, /Visibility: .*payload\.visibility==="private"/);
  assert.match(source, /Schedule: .*payload\.scheduledStartAt/);
  assert.match(source, /const recordingLabels=\{none:/);
  assert.match(source, /if\(payload\.recordingChoice!=="none"\)\{[\s\S]*?Recording storage:[\s\S]*?completed recording will be checked against your storage allowance/);
  assert.match(source, /You can review this .*payload\.visibility==="private"\?/);
  assert.match(source, /These are estimates only\. No payment will be taken now\./);
  assert.doesNotMatch(source, /No payment will be taken at this stage\./);
  assert.doesNotMatch(source, /Saving a draft does not charge you/);
});

test("livestream setup cannot be saved as a draft until paid checkout is ready", () => {
  assert.match(source, /if\(data\.paymentAvailable\)\{[\s\S]*?saveDraftButton\.classList\.remove\("hidden"\);[\s\S]*?\}else\{[\s\S]*?Paid checkout is not ready yet\.[\s\S]*?saveDraftButton\.classList\.add\("hidden"\);/);
});

test("host studio asks for browser confirmation before leaving while a broadcast is ready or live", () => {
  assert.match(studioSource, /shouldWarnBeforeUnload=false/);
  assert.match(studioSource, /if\(data\.status==="ready"\)\{\s*shouldWarnBeforeUnload=true/);
  assert.match(studioSource, /if\(data\.status==="live"\)\{\s*shouldWarnBeforeUnload=true/);
  assert.match(studioSource, /window\.addEventListener\("beforeunload",event=>\{\s*if\(!shouldWarnBeforeUnload\)return;\s*event\.preventDefault\(\);\s*event\.returnValue="";/);
  assert.match(studioSource, /if\(data\.status==="ending"\)\{\s*shouldWarnBeforeUnload=false/);
  assert.match(studioSource, /if\(data\.status==="ended"\)\{\s*shouldWarnBeforeUnload=false/);
});