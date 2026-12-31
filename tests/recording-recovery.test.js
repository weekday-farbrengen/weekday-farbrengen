import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const recording = await readFile(new URL("../public/recording.js", import.meta.url), "utf8");
const recordPage = await readFile(new URL("../public/record.html", import.meta.url), "utf8");
const studio = await readFile(new URL("../public/livestream-studio.js", import.meta.url), "utf8");
const studioPage = await readFile(new URL("../public/livestream-studio.html", import.meta.url), "utf8");

test("local recording checkpoints media chunks in IndexedDB and exposes unfinished-session recovery", () => {
  assert.match(recording, /indexedDB\.open\(RECOVERY_DB,1\)/);
  assert.match(recording, /recoveryWrite\('chunks'/);
  assert.match(recording, /readRecoverableSession\(\)/);
  assert.match(recording, /Recover the saved portion/);
  assert.match(recordPage, /id="record-recovery"/);
  assert.match(recordPage, /Recover saved portion/);
  assert.match(recordPage, /Discard saved portion/);
});

test("local recovery is explicitly device-only and warns that checkpoints are not guaranteed backups", () => {
  assert.match(recordPage, /not uploaded and the site keeps no copy/);
  assert.match(recordPage, /not a guaranteed backup/);
  assert.match(recording, /saved portion only/);
});

test("host can request a fresh token and rejoin the same active broadcast after returning", () => {
  assert.match(studio, /\/host-token/);
  assert.match(studio, /reconnectHostButton/);
  assert.match(studio, /started=false;[\s\S]*?await startStudio\(\)/);
  assert.match(studioPage, /reopen the same studio link/);
  assert.match(studioPage, /id="reconnect-host"/);
});


test("completed local recording recovery data is cleared only after explicit user verification", () => {
  assert.match(recordPage, /id="record-clear-recovery"/);
  assert.match(recording, /await checkpointQueue;[\s\S]*?await recoveryDelete\(recoverySessionId\)/);
  assert.match(recording, /The browser recovery copy has been cleared from this device/);
  assert.match(recordPage, /I verified the saved file — clear browser recovery copy/);
  assert.match(recordPage, /until you explicitly clear it after verification/);
});


test("local recovery cleanup control is restored for each new or recovered recording", () => {
  assert.match(recording, /if\(clearRecoveryButton\)clearRecoveryButton\.hidden=false/);
  assert.match(recording, /recoverySessionId=pendingRecovery\.id;if\(clearRecoveryButton\)clearRecoveryButton\.hidden=false/);
});


test("a completed or recovered recovery copy must be cleared before another recording can start", () => {
  assert.match(recording, /starting\|\|!!pendingRecovery\|\|!!recoverySessionId/);
  assert.match(recording, /if\(recoverySessionId\)\{setStatus\('Verify and save the previous recording, then clear its browser recovery copy before starting another recording\.'/);
  assert.match(recording, /The browser recovery copy has been cleared from this device\. You can start another recording now\.[\s\S]*?setControls\(\)/);
});


test("completed recovery sessions remain discoverable after a page reload", () => {
  assert.match(recording, /item\.state==='recording'\|\|item\.state==='completed'/);
  assert.match(recording, /session\.state==='completed'\?/);
  assert.match(recordPage, /Recording recovery copy found/);
  assert.match(recordPage, /Recover the saved portion to download it again/);
});


test("stopping a local recording marks its recovery copy completed after pending checkpoints settle", () => {
  assert.match(recording, /const completedSessionId=recoverySessionId/);
  assert.match(recording, /checkpointQueue=checkpointQueue\.then\(\(\)=>\{[\s\S]*?if\(recoveryCheckpointFailed\)return;[\s\S]*?state:'completed'/);
  assert.match(recording, /recoveryCheckpointFailed=true/);
  assert.match(recording, /recoveryCheckpointFailed=false/);
  assert.match(recording, /download\.addEventListener\('click',[\s\S]*?if\(recoveryCheckpointFailed\)return;[\s\S]*?state:'completed'/);
});


test("failed recorder startup removes its provisional recovery session so the user can retry", () => {
  assert.match(recording, /await recoveryDelete\(failedSessionId\);[\s\S]*?recoverySessionId=null;checkpointIndex=0;checkpointQueue=Promise\.resolve\(\)/);
  assert.match(recording, /Could not clear a failed local recording setup entry/);
  assert.match(recording, /recoverySessionId\?'Could not start recording\. A local recovery entry could not be cleared/);
});


test("recording start is blocked when prior recovery state cannot be inspected", () => {
  assert.match(recording, /let recoveryInspectionFailed=false/);
  assert.match(recording, /recoveryInspectionFailed\|\|!warning\.checked/);
  assert.match(recording, /Could not check for an earlier saved recording on this device/);
  assert.match(recording, /Reload this page before starting a new recording so earlier recovery data can be checked/);
  assert.match(recording, /if\(!\('indexedDB' in window\)\)\{setStatus\('This browser does not provide local recovery storage/);
});
