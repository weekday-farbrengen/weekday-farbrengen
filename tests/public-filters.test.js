import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [home, homeHtml, allHtml, allJs, map] = await Promise.all([
  readFile(new URL('../public/app.js', import.meta.url), 'utf8'),
  readFile(new URL('../public/index.html', import.meta.url), 'utf8'),
  readFile(new URL('../public/all-farbrengens.html', import.meta.url), 'utf8'),
  readFile(new URL('../public/all-farbrengens.js', import.meta.url), 'utf8'),
  readFile(new URL('../public/map.js', import.meta.url), 'utf8')
]);

test('homepage directory filters react to dropdown and location changes', () => {
  for (const id of ['filter-day', 'filter-cadence', 'filter-format', 'filter-place']) assert.ok(home.includes("'" + id + "'"));
  assert.ok(home.includes("addEventListener('change',renderCircles)"));
  assert.ok(home.includes("addEventListener('input',renderCircles)"));
  assert.ok(home.includes("c.neighborhood||''"));
});

test('homepage cadence filter includes one-off circles', () => {
  assert.ok(homeHtml.includes('<option>One-off</option>'));
});

test('All Farbrengens exposes the Mixed format filter', () => {
  assert.ok(allHtml.includes('<option>Mixed</option>'));
});

test('All Farbrengens filters update immediately as users change them', () => {
  assert.ok(allJs.includes("addEventListener('change',applyFilters)"));
  assert.ok(allJs.includes("addEventListener('input',applyFilters)"));
});

test('map geolocation always has a timeout and restores the control', () => {
  assert.ok(map.includes('const watchdog=setTimeout'));
  assert.ok(map.includes("button.disabled=false;button.textContent='Find near me'"));
  assert.ok(map.includes('maximumAge:60000'));
});
