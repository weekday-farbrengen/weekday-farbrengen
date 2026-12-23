function base64UrlFromBytes(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function base64UrlFromText(value) {
  return base64UrlFromBytes(new TextEncoder().encode(value));
}

function decodePrivateKey(value) {
  if (typeof value !== "string" || !value.trim()) throw new Error("Mux signing key is not configured.");
  let material = value.trim();
  if (!material.includes("-----BEGIN")) {
    try {
      const decoded = atob(material.replace(/\s/g, ""));
      if (decoded.includes("-----BEGIN")) material = decoded;
      else return Uint8Array.from(decoded, char => char.charCodeAt(0));
    } catch {
      throw new Error("Mux signing key format is invalid.");
    }
  }
  const body = material
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s/g, "");
  if (!body) throw new Error("Mux signing key format is invalid.");
  try {
    const binary = atob(body);
    return Uint8Array.from(binary, char => char.charCodeAt(0));
  } catch {
    throw new Error("Mux signing key format is invalid.");
  }
}

/**
 * Signs a Mux playback JWT using the Mux signing-key private key.
 * The private key remains server-side. The caller controls the deadline;
 * private viewer routes should derive it from the persisted broadcast ceiling.
 */
export async function createMuxPlaybackToken({
  playbackId,
  keyId,
  privateKey,
  expiresAtMs,
  nowMs = Date.now()
}) {
  if (typeof playbackId !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(playbackId)) {
    throw new Error("Mux playback ID is invalid.");
  }
  if (typeof keyId !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(keyId)) {
    throw new Error("Mux signing key ID is invalid.");
  }
  if (!Number.isSafeInteger(expiresAtMs) || expiresAtMs <= nowMs) {
    throw new Error("Mux playback token expiry must be in the future.");
  }

  const header = base64UrlFromText(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64UrlFromText(JSON.stringify({
    sub: playbackId,
    aud: "v",
    exp: Math.floor(expiresAtMs / 1000),
    kid: keyId
  }));
  const signingInput = header + "." + payload;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    decodePrivateKey(privateKey),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(signingInput)
  );
  return signingInput + "." + base64UrlFromBytes(new Uint8Array(signature));
}
