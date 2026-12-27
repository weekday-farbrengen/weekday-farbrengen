import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("circle location search and verification use Google Maps only", async () => {
  const worker = await readFile(new URL("../src/worker.js", import.meta.url), "utf8");
  const circleForm = await readFile(new URL("../public/circle.js", import.meta.url), "utf8");
  assert.match(worker, /maps\\.googleapis\\.com\\/maps\\/api\\/geocode\\/json/);
  assert.match(worker, /places\\.googleapis\\.com\\/v1\\/places:autocomplete/);
  assert.match(worker, /GOOGLE_MAPS_API_KEY/);
  assert.match(worker, /Google Maps location verification is not configured/);
  assert.doesNotMatch(worker, /TOMTOM_API_KEY|HERE_API_KEY|tomtom\\.com|hereapi\\.com|overpass-api|private\\.coffee|regionalOverpass|lookupOverpass|photon\\.komoot\\.io/);
  assert.doesNotMatch(circleForm, /photon\\.komoot\\.io|nominatim/);
});
