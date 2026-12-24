import test from "node:test";
import assert from "node:assert/strict";
import { sanitizePublicLocation } from "../src/public-location.js";

test("public location removes internal possible-block metadata", () => {
  assert.equal(
    sanitizePublicLocation("Albany Avenue, between Eastern Parkway and Union Street · possible block 1"),
    "Albany Avenue, between Eastern Parkway and Union Street"
  );
});

test("public location removes internal match metadata", () => {
  assert.equal(
    sanitizePublicLocation("John Street & Schenectady Avenue · match 1"),
    "John Street & Schenectady Avenue"
  );
});

test("public location leaves ordinary public intersection text unchanged", () => {
  assert.equal(
    sanitizePublicLocation("Main Street & First Avenue"),
    "Main Street & First Avenue"
  );
});
