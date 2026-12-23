import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { StreamingSha256 } from "../src/media/sha256-stream.js";

function expected(value) {
  return createHash("sha256").update(value).digest("hex");
}

test("streaming SHA-256 matches standard digests for empty and short inputs", () => {
  assert.equal(new StreamingSha256().digest(), expected(""));
  const abc = new StreamingSha256().update(new TextEncoder().encode("abc")).digest();
  assert.equal(abc, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

test("streaming SHA-256 is independent of chunk boundaries", () => {
  const bytes = new TextEncoder().encode("The quick brown fox jumps over the lazy dog".repeat(1000));
  const hasher = new StreamingSha256();
  for (let offset = 0; offset < bytes.length; offset += 17) {
    hasher.update(bytes.subarray(offset, Math.min(bytes.length, offset + 17)));
  }
  assert.equal(hasher.digest(), expected(bytes));
});

test("streaming SHA-256 handles large streams and typed array views", () => {
  const bytes = new Uint8Array(2 * 1024 * 1024 + 37);
  for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31 + 7) & 255;
  const hasher = new StreamingSha256();
  hasher.update(bytes.subarray(0, 19));
  hasher.update(bytes.subarray(19, 65539));
  hasher.update(bytes.subarray(65539));
  assert.equal(hasher.digest(), expected(bytes));
});

test("streaming SHA-256 rejects invalid or post-finalization updates", () => {
  const hasher = new StreamingSha256();
  assert.throws(() => hasher.update("not bytes"), /must be bytes/);
  hasher.update(new Uint8Array([1]));
  hasher.digest();
  assert.throws(() => hasher.update(new Uint8Array([2])), /already finalized/);
  assert.throws(() => hasher.digest(), /already finalized/);
});
