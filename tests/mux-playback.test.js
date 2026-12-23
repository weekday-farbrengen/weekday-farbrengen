import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { createMuxPlaybackToken } from "../src/livestream/mux-playback.js";

function makeKeyPair() {
  const pair = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" }
  });
  return pair;
}

test("Mux playback token signs RS256 claims with a base64-encoded PEM key", async () => {
  const { privateKey, publicKey } = makeKeyPair();
  const encodedPrivateKey = Buffer.from(privateKey, "utf8").toString("base64");
  const nowMs = 1_800_000_000_000;
  const expiresAtMs = nowMs + 60 * 60 * 1000;
  const token = await createMuxPlaybackToken({
    playbackId: "abcdefgh12345678",
    keyId: "signing-key-123456",
    privateKey: encodedPrivateKey,
    expiresAtMs,
    nowMs
  });
  const [headerPart, payloadPart, signaturePart] = token.split(".");
  const header = JSON.parse(Buffer.from(headerPart, "base64url").toString("utf8"));
  const payload = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8"));
  assert.equal(header.alg, "RS256");
  assert.equal(payload.sub, "abcdefgh12345678");
  assert.equal(payload.aud, "v");
  assert.equal(payload.kid, "signing-key-123456");
  assert.equal(payload.exp, Math.floor(expiresAtMs / 1000));
  assert.equal(
    verify(
      "RSA-SHA256",
      Buffer.from(headerPart + "." + payloadPart),
      publicKey,
      Buffer.from(signaturePart, "base64url")
    ),
    true
  );
});

test("Mux playback token rejects an already-expired deadline", async () => {
  const { privateKey } = makeKeyPair();
  await assert.rejects(
    createMuxPlaybackToken({
      playbackId: "abcdefgh12345678",
      keyId: "signing-key-123456",
      privateKey: Buffer.from(privateKey, "utf8").toString("base64"),
      expiresAtMs: 1000,
      nowMs: 1000
    }),
    /expiry must be in the future/
  );
});

test("Mux playback token rejects invalid playback identifiers", async () => {
  await assert.rejects(
    createMuxPlaybackToken({
      playbackId: "bad id",
      keyId: "signing-key-123456",
      privateKey: "not-used",
      expiresAtMs: 2000,
      nowMs: 1000
    }),
    /playback ID is invalid/
  );
});
