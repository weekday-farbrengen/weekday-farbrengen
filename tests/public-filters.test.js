import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [home, allHtml, map] = await Promise.all([
  readFile(new URL('../public/app.js', import.meta.url), 'utf8'),
  readFile(new URL('../public/all-farbrengens.html', import.meta.url), 'utf8'),
  readFile(new URL('../public/map.js', import.meta.url), 'utf8')
]);

test('homepage directory filters react to dropdown and location changes', () => {
  for (const id of ['filter-day', 'filter-cadence', 'filter-format', 'filter-place']) assert.ok(home.includes("'" + id + "'"));
  assert.match(home, /addEventListener\('change',renderCircles\)/);
  assert.match(home, /filter-location.*addEventListener\('input',renderCircles\)/);
  assert.match(home, /String\(c\.neighborhood\|\|'\'\)\.toLowerCase\(\)/);
});

test('All Farbrengens exposes the Mixed format filter', () => {
  assert.match(allHtml, /<option>Mixed<\/option>/);
});

test('map geolocation always has a timeout and restores the control', () => {
  assert.match(map, /const watchdog=setTimeout\(\(\)=>finish\(/);
  assert.match(map, /button\.disabled=false;button\.textContent='Find near me'/);
  assert.match(map, /maximumAge:60000/);
});
