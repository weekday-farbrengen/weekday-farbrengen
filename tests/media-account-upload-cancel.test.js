import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const client = await readFile(new URL("../public/media-account.js", import.meta.url), "utf8");

test("a newly created or resumed upload exposes its cancellation control", () => {
  assert.match(client, /selectedResumeUpload=\{\.\.\.intent,fileName:file\.name,contentType:type,sizeBytes:file\.size\};\s*if\(uploadCancelButton\)\{uploadCancelButton\.hidden=false;uploadCancelButton\.disabled=false\}/);
});

test("active hosted upload part requests can be aborted before server-side cancellation", () => {
  assert.match(client, /let uploadAbortController=null/);
  assert.match(client, /if\(uploadAbortController\)uploadAbortController\.abort\(\)/);
  assert.match(client, /uploadPartWithProgress\([^;]+controller\.signal/);
  assert.match(client, /signal\?\.addEventListener\("abort",abort/);
  assert.match(client, /if\(uploadCancelPending\)throw new Error\("Upload cancellation was requested\."/);
});

test("ambiguous cancellation keeps reserved storage protected and permits retry", () => {
  assert.match(client, /result\.status==="canceling"/);
  assert.match(client, /Your reserved space remains protected; retry cancellation later/);
  assert.match(client, /Storage confirmed cleanup and released the reserved space/);
  assert.match(client, /if\(!uploadCancelPending\)uploadStatus\.textContent/);
});


test("file selection stays locked while an upload is active so its cancel target cannot change", () => {
  assert.match(client, /uploadButton\.disabled=true;\s*mediaFileInput\.disabled=true;/);
  assert.match(client, /mediaFileInput\.disabled=false;/);
});


test("hosted upload progress reports transferred bytes continuously instead of only part boundaries", () => {
  assert.match(client, /request\.upload\.addEventListener\("progress"/);
  assert.match(client, /setUploadProgress\(start\+loaded,file\.size,partNumber,intent\.partCount\)/);
  assert.match(client, /media-upload-progress/);
  assert.match(client, /formatBytes\(sent\).*formatBytes\(safeTotal\)/);
});


test("successful hosted upload parts are not retried and do not parse a nonexistent Fetch response", () => {
  assert.match(client, /partUploaded=true;\s*break;/);
  assert.match(client, /if\(!partUploaded\)throw lastError/);
  const uploadFlow=client.slice(client.indexOf("let partUploaded"),client.indexOf('uploadStatus.textContent="Verifying and assembling'));
  assert.doesNotMatch(uploadFlow, /await response\.json\(\)/);
});

test("resumed completed parts advance the overall byte progress before the next part", () => {
  assert.match(client, /setUploadProgress\(end,file\.size,partNumber,intent\.partCount\);\s*uploadStatus\.textContent="Resuming upload… "/);
  assert.match(client, /uploadProgress\.value=0/);
});

test("storage and billing page displays used, total, reserved, and available quota", async () => {
  const html = await readFile(new URL("../public/media-account.html", import.meta.url), "utf8");
  assert.match(html, /id="media-storage-usage-panel"/);
  assert.match(html, /id="media-storage-usage-status"/);
  assert.match(html, /id="media-storage-usage-refresh"/);
  assert.match(client, /mediaApi\("\/api\/media\/items"/);
  assert.match(client, /q\.usedBytes/);
  assert.match(client, /q\.totalBytes/);
  assert.match(client, /q\.reservedBytes/);
  assert.match(client, /q\.availableBytes/);
});
