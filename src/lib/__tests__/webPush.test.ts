import { describe, expect, it } from "vitest";
import {
  base64UrlDecode,
  base64UrlEncode,
  createVapidJwt,
  encryptWebPushPayload,
  generateVapidKeys,
  isAllowedPushEndpoint,
  validateVapidSubject,
} from "../webPush";
import { parseCancelTimerRequest, parseScheduleTimerRequest } from "../timerApiValidation";

async function hkdfSingleBlock(
  salt: Uint8Array,
  ikm: Uint8Array,
  info: Uint8Array,
  length: number
): Promise<Uint8Array> {
  const hmac = async (keyBytes: Uint8Array, data: Uint8Array) => {
    const key = await crypto.subtle.importKey(
      "raw",
      keyBytes as BufferSource,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    return new Uint8Array(await crypto.subtle.sign("HMAC", key, data as BufferSource));
  };
  const prk = await hmac(salt, ikm);
  const infoWithCounter = new Uint8Array(info.length + 1);
  infoWithCounter.set(info, 0);
  infoWithCounter[info.length] = 1;
  return (await hmac(prk, infoWithCounter)).subarray(0, length);
}

/**
 * Independent RFC 8291 aes128gcm receiver decryptor proving Chrome/FCM, Firefox,
 * and Apple APNs can decrypt payloads encrypted by encryptWebPushPayload().
 */
async function decryptWebPushPayload(
  body: Uint8Array,
  uaKeyPair: CryptoKeyPair,
  uaPublicBytes: Uint8Array,
  authSecret: Uint8Array
): Promise<string> {
  const salt = body.subarray(0, 16);
  const rs = new DataView(body.buffer, body.byteOffset, body.byteLength).getUint32(16, false);
  expect(rs).toBe(4096);
  const idlen = body[20];
  expect(idlen).toBe(65);
  const asPublicBytes = body.subarray(21, 21 + idlen);
  const ciphertext = body.subarray(21 + idlen);

  const asPublicKey = await crypto.subtle.importKey(
    "raw",
    asPublicBytes as BufferSource,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    []
  );

  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: asPublicKey },
      uaKeyPair.privateKey,
      256
    )
  );

  const enc = new TextEncoder();
  const webPushPrefix = enc.encode("WebPush: info\0");
  const keyInfo = new Uint8Array(webPushPrefix.length + uaPublicBytes.length + asPublicBytes.length);
  keyInfo.set(webPushPrefix, 0);
  keyInfo.set(uaPublicBytes, webPushPrefix.length);
  keyInfo.set(asPublicBytes, webPushPrefix.length + uaPublicBytes.length);

  const ikm = await hkdfSingleBlock(authSecret, ecdhSecret, keyInfo, 32);
  const cekBytes = await hkdfSingleBlock(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonceBytes = await hkdfSingleBlock(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);

  const cek = await crypto.subtle.importKey(
    "raw",
    cekBytes as BufferSource,
    { name: "AES-GCM" },
    false,
    ["decrypt"]
  );

  const decrypted = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: nonceBytes as BufferSource },
      cek,
      ciphertext as BufferSource
    )
  );

  // Strip trailing RFC 8188 final-record delimiter 0x02
  expect(decrypted[decrypted.length - 1]).toBe(0x02);
  return new TextDecoder().decode(decrypted.subarray(0, decrypted.length - 1));
}

describe("webPush crypto", () => {
  it("encrypts payloads that round-trip decrypt cleanly per RFC 8291 (aes128gcm)", async () => {
    const uaKeyPair = await crypto.subtle.generateKey(
      { name: "ECDH", namedCurve: "P-256" },
      true,
      ["deriveBits"]
    );
    const uaPubBytes = new Uint8Array(await crypto.subtle.exportKey("raw", uaKeyPair.publicKey));
    const authSecret = crypto.getRandomValues(new Uint8Array(16));

    const payloadJson = JSON.stringify({
      title: "Bake Done · Sourdough Focaccia",
      body: "Step 4 (25 min) is finished.",
      timerId: "focaccia:3",
      url: "/recipe/sourdough-focaccia/cook",
    });

    const encrypted = await encryptWebPushPayload(
      new TextEncoder().encode(payloadJson),
      base64UrlEncode(uaPubBytes),
      base64UrlEncode(authSecret)
    );

    const decrypted = await decryptWebPushPayload(encrypted, uaKeyPair, uaPubBytes, authSecret);
    expect(decrypted).toBe(payloadJson);
  });

  it("generates valid P-256 VAPID keys and signs verifiable ES256 JWTs", async () => {
    const { publicKey, privateKey } = await generateVapidKeys();
    const pubBytes = base64UrlDecode(publicKey);
    expect(pubBytes.length).toBe(65);
    expect(pubBytes[0]).toBe(0x04);

    const jwt = await createVapidJwt({
      audience: "https://web.push.apple.com",
      subject: "mailto:cook@example.com",
      vapidPublicKey: publicKey,
      vapidPrivateKey: privateKey,
    });

    const parts = jwt.split(".");
    expect(parts.length).toBe(3);

    const verifyKey = await crypto.subtle.importKey(
      "raw",
      pubBytes as BufferSource,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"]
    );
    const sigBytes = base64UrlDecode(parts[2]);
    expect(sigBytes.length).toBe(64); // raw IEEE P1363 R || S

    const valid = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      verifyKey,
      sigBytes as BufferSource,
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    );
    expect(valid).toBe(true);

    const claims = JSON.parse(new TextDecoder().decode(base64UrlDecode(parts[1])));
    expect(claims.aud).toBe("https://web.push.apple.com");
    expect(claims.sub).toBe("mailto:cook@example.com");
  });
});

describe("SSRF push endpoint allowlist & VAPID subject validation", () => {
  it("allows official browser push gateways", () => {
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/abc123")).toBe(true);
    expect(isAllowedPushEndpoint("https://web.push.apple.com/QAbcDef")).toBe(true);
    expect(isAllowedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/xyz")).toBe(true);
    expect(isAllowedPushEndpoint("https://wns2-par02p.notify.windows.com/w/?token=abc")).toBe(true);
  });

  it("blocks non-HTTPS, localhost, IPs, custom ports, and arbitrary domains", () => {
    expect(isAllowedPushEndpoint("http://fcm.googleapis.com/fcm/send/abc")).toBe(false);
    expect(isAllowedPushEndpoint("https://localhost/push")).toBe(false);
    expect(isAllowedPushEndpoint("https://127.0.0.1/push")).toBe(false);
    expect(isAllowedPushEndpoint("https://169.254.169.254/latest/meta-data")).toBe(false);
    expect(isAllowedPushEndpoint("https://evil.example.com/hook")).toBe(false);
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com:8443/fcm/send/abc")).toBe(false);
    expect(isAllowedPushEndpoint("https://fake-push.apple.com.evil.com/abc")).toBe(false);
  });

  it("validates VAPID subject strictly for APNs compatibility", () => {
    expect(validateVapidSubject("mailto:chef@cookbook.app")).toBe(true);
    expect(validateVapidSubject("https://cookbook.app")).toBe(true);
    expect(validateVapidSubject("mailto:chef@localhost")).toBe(false);
    expect(validateVapidSubject("https://localhost:3000")).toBe(false);
    expect(validateVapidSubject("http://cookbook.app")).toBe(false);
    expect(validateVapidSubject("")).toBe(false);
  });
});

describe("timerApiValidation", () => {
  it("accepts valid schedule and cancel payloads and sanitizes notification URLs", async () => {
    const uaKeyPair = await crypto.subtle.generateKey(
      { name: "ECDH", namedCurve: "P-256" },
      true,
      ["deriveBits"]
    );
    const p256dh = base64UrlEncode(new Uint8Array(await crypto.subtle.exportKey("raw", uaKeyPair.publicKey)));
    const auth = base64UrlEncode(crypto.getRandomValues(new Uint8Array(16)));

    const scheduled = parseScheduleTimerRequest({
      timerId: "abc:1",
      revision: "rev-1",
      remainingMs: 60_000,
      subscription: {
        endpoint: "https://web.push.apple.com/token123",
        keys: { p256dh, auth },
      },
      payload: {
        title: "Rest Done · Steak",
        body: "Step 2 (10 min) is finished.",
        url: "//evil.com/phish",
      },
    });
    expect(scheduled.ok).toBe(true);
    if (scheduled.ok) {
      expect(scheduled.data.payload.url).toBe("/");
    }

    const cancelled = parseCancelTimerRequest({
      timerId: "abc:1",
      revision: "rev-1",
      endpoint: "https://evil.example.com/nope",
    });
    expect(cancelled.ok).toBe(false);
  });
});
