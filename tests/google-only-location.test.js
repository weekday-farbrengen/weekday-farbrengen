import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("circle location search and verification use Google Maps only", async () => {
  const worker = await readFile(new URL("../src/worker.js", import.meta.url), "utf8");
  const circleForm = await readFile(new URL("../public/circle.js", import.meta.url), "utf8");
  const homeApp = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
  assert.ok(worker.includes("maps.googleapis.com/maps/api/geocode/json"));
  assert.ok(worker.includes("places.googleapis.com/v1/places:autocomplete"));
  assert.ok(worker.includes("kind===\'area\'?[\'(regions)\']"), "Neighborhood autocomplete must return geographic regions, not broad related places.");
  assert.ok(worker.includes("GOOGLE_MAPS_API_KEY"));
  assert.ok(worker.includes("maps.googleapis.com/maps/api/timezone/json"), "Time-zone detection must use the server-side Google Time Zone API.");
  assert.ok(worker.includes("u.pathname==='/api/location/timezone'"), "The Worker must expose the time-zone lookup route.");
  assert.ok(circleForm.includes("api('/api/location/timezone'"), "The create-circle form must resolve time zones through the Worker.");
  assert.doesNotMatch(circleForm, /timeapi[.]io/, "The browser must not depend on the third-party time-zone service.");
  assert.ok(worker.includes("Google Maps location verification is not configured"));
  for (const retiredProvider of ["TOMTOM_API_KEY", "tomtom.com", "HERE_API_KEY", "hereapi.com", "overpass-api", "private.coffee", "regionalOverpass", "lookupOverpass"]) {
    assert.ok(!worker.includes(retiredProvider), "Worker must not use " + retiredProvider);
  }
  assert.doesNotMatch(circleForm, /https:\/\/photon[.]komoot[.]io(?:\/|["\'`])/);
  assert.ok(!circleForm.includes("nominatim"));
  assert.doesNotMatch(homeApp, /https:\/\/photon[.]komoot[.]io(?:\/|["\'`])/);
  assert.ok(circleForm.includes("/api/location/suggestions"));
});
