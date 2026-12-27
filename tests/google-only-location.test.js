import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("public intersection verification uses Google Maps only", async () => {
  const worker = await readFile(new URL("../src/worker.js", import.meta.url), "utf8");
  assert.match(worker, /maps\.googleapis\.com\/maps\/api\/geocode\/json/);
  assert.match(worker, /GOOGLE_MAPS_API_KEY/);
  assert.match(worker, /Google Maps location verification is not configured/);\n  assert.match(worker, /places\\.googleapis\\.com/);
  const circleForm = await readFile(new URL("../public/circle.js", import.meta.url), "utf8");\n  assert.match(circleForm, /api\\/location\\/suggestions/);\n  assert.doesNotMatch(circleForm, /photon\\.komoot\\.io|nominatim/);\n  assert.doesNotMatch(worker, /TOMTOM_API_KEY|HERE_API_KEY|tomtom\.com|hereapi\.com|overpass-api|private\.coffee|regionalOverpass|lookupOverpass/);
});
