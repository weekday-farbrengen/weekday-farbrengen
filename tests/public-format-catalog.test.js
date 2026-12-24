import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const index = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const create = readFileSync(new URL("../public/create-circle.html", import.meta.url), "utf8");

test("public format catalog contains the seven core formats plus Mixed", () => {
  const start = app.indexOf("const formats=[");
  const end = app.indexOf("\n];", start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const catalog = app.slice(start, end);
  const names = [...catalog.matchAll(/short:'([^']+)'/g)].map(match => match[1]);
  assert.deepEqual(names, [
    "Giving", "Fire", "Learning", "Accountability",
    "Gratitude", "Mission", "Gentle", "Mixed"
  ]);
});

test("public home and circle creation copy identify all eight formats", () => {
  assert.match(index, /The eight formats/);
  assert.match(index, /SEVEN CORE PATHS \+ MIXED/);
  assert.match(create, /Eight Formats/);
  assert.match(create, /seven core structures or the Mixed format/);
});
