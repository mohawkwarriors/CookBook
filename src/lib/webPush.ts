/**
 * Zero-dependency Web Push sender implementing RFC 8291 (aes128gcm content encoding)
 * and RFC 8292 (VAPID ES256 authentication) using only standard Web Crypto APIs.
 *
 * Works identically in Cloudflare Workers and Node.js 22+.
 */

export interface PushSubscriptionData {
  endpoint: string;
  expirationTime?: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export interface WebPushPayload {
  title: string;
  body: string;
  timerId: string;
  url: string;
  actionLabel?: string;
}

export interface SendWebPushOptions {
  subscription: PushSubscriptionData;
  payload: WebPushPayload;
  vapidPublicKey: string;
  vapidPrivateKey: string;
  vapidSubject: string;
  ttlSeconds?: number;
  urgency?: "very-low" | "low" | "normal" | "high";
  topic?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface SendWebPushResult {
  ok: boolean;
  status: number;
  expired: boolean;
  error?: string;
}

const MAX_ENCRYPTED_PLAINTEXT_BYTES = 2048;

const ALLOWED_EXACT_PUSH_HOSTS = new Set([
  "fcm.googleapis.com",
  "android.googleapis.com",
  "updates.push.services.mozilla.com",
]);

const ALLOWED_PUSH_HOST_SUFFIXES = [
  ".push.apple.com",
  ".notify.windows.com",
  ".push.samsungosp.com",
];

function isIpLiteral(hostname: string): boolean {
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)) return true;
  if (hostname.includes(":")) return true; // IPv6 literal
  return false;
}

/**
 * Strict HTTPS allowlist validating that a push subscription endpoint belongs to
 * an official browser Web Push gateway (prevents SSRF when the server POSTs to it).
 */
export function isAllowedPushEndpoint(endpoint: string): boolean {
  if (!endpoint || typeof endpoint !== "string") return false;
  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    return false;
  }

  if (parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password) return false;
  if (parsed.port && parsed.port !== "443") return false;

  const host = parsed.hostname.toLowerCase();
  if (!host || isIpLiteral(host)) return false;
  if (host === "localhost" || host.endsWith(".localhost")) return false;

  if (ALLOWED_EXACT_PUSH_HOSTS.has(host)) return true;
  return ALLOWED_PUSH_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix) && host.length > suffix.length);
}

/**
 * Validates VAPID `sub` claim. Apple Push Notification Service (APNs) strictly
 * rejects empty or localhost subjects.
 */
export function validateVapidSubject(subject: string): boolean {
  if (!subject || typeof subject !== "string") return false;
  const trimmed = subject.trim();
  if (/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/i.test(trimmed)) {
    return !/@localhost$/i.test(trimmed);
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (!host || host === "localhost" || host.endsWith(".localhost") || isIpLiteral(host)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function base64UrlDecode(input: string): Uint8Array {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padding = "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(normalized + padding);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const a of arrays) total += a.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

async function hmacSha256(keyBytes: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes as BufferSource,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, data as BufferSource);
  return new Uint8Array(sig);
}

/**
 * HKDF-Extract + HKDF-Expand (single 32-byte block max, matching RFC 8291).
 */
async function hkdf(
  salt: Uint8Array,
  ikm: Uint8Array,
  info: Uint8Array,
  length: number
): Promise<Uint8Array> {
  const prk = await hmacSha256(salt, ikm);
  const t1 = await hmacSha256(prk, concatBytes(info, new Uint8Array([1])));
  return t1.subarray(0, length);
}

const TEXT_ENCODER = new TextEncoder();

export async function generateVapidKeys(): Promise<{
  publicKey: string;
  privateKey: string;
}> {
  const keyPair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"]
  );
  const rawPub = new Uint8Array(await crypto.subtle.exportKey("raw", keyPair.publicKey));
  const jwkPriv = await crypto.subtle.exportKey("jwk", keyPair.privateKey);
  if (!jwkPriv.d) {
    throw new Error("Failed to export VAPID private key scalar.");
  }
  return {
    publicKey: base64UrlEncode(rawPub),
    privateKey: jwkPriv.d,
  };
}

/**
 * Builds an RFC 8292 ES256 VAPID JWT signed with IEEE P1363 raw 64-byte signature.
 */
export async function createVapidJwt(params: {
  audience: string;
  subject: string;
  vapidPublicKey: string;
  vapidPrivateKey: string;
  expirationSeconds?: number;
}): Promise<string> {
  const pubBytes = base64UrlDecode(params.vapidPublicKey);
  if (pubBytes.length !== 65 || pubBytes[0] !== 0x04) {
    throw new Error("Invalid VAPID public key (expected uncompressed 65-byte P-256 point).");
  }
  const x = base64UrlEncode(pubBytes.subarray(1, 33));
  const y = base64UrlEncode(pubBytes.subarray(33, 65));

  const jwk: JsonWebKey = {
    kty: "EC",
    crv: "P-256",
    x,
    y,
    d: params.vapidPrivateKey,
    ext: false,
  };

  const signingKey = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"]
  );

  const header = base64UrlEncode(TEXT_ENCODER.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const exp =
    params.expirationSeconds ?? Math.floor(Date.now() / 1000) + 12 * 60 * 60; // 12h (max allowed is 24h)
  const payload = base64UrlEncode(
    TEXT_ENCODER.encode(
      JSON.stringify({
        aud: params.audience,
        exp,
        sub: params.subject,
      })
    )
  );

  const unsignedToken = `${header}.${payload}`;
  const sig = new Uint8Array(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      signingKey,
      TEXT_ENCODER.encode(unsignedToken)
    )
  );

  return `${unsignedToken}.${base64UrlEncode(sig)}`;
}

/**
 * Encrypts a UTF-8 Web Push message using RFC 8291 (aes128gcm content encoding).
 * Format: salt(16) || rs(4) || idlen(1) || keyid(65) || ciphertext || tag(16)
 */
export async function encryptWebPushPayload(
  plaintext: Uint8Array,
  clientPublicKeyBase64Url: string,
  authSecretBase64Url: string
): Promise<Uint8Array> {
  if (plaintext.length > MAX_ENCRYPTED_PLAINTEXT_BYTES) {
    throw new Error(`Push payload exceeds ${MAX_ENCRYPTED_PLAINTEXT_BYTES} bytes.`);
  }

  const uaPublicBytes = base64UrlDecode(clientPublicKeyBase64Url);
  const authSecret = base64UrlDecode(authSecretBase64Url);

  if (uaPublicBytes.length !== 65 || uaPublicBytes[0] !== 0x04) {
    throw new Error("Invalid subscription p256dh key.");
  }
  if (authSecret.length !== 16) {
    throw new Error("Invalid subscription auth secret.");
  }

  const uaPublicKey = await crypto.subtle.importKey(
    "raw",
    uaPublicBytes as BufferSource,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    []
  );

  const localKeyPair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"]
  );
  const asPublicBytes = new Uint8Array(
    await crypto.subtle.exportKey("raw", localKeyPair.publicKey)
  );

  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: uaPublicKey },
      localKeyPair.privateKey,
      256
    )
  );

  const keyInfo = concatBytes(
    TEXT_ENCODER.encode("WebPush: info\0"),
    uaPublicBytes,
    asPublicBytes
  );
  const ikm = await hkdf(authSecret, ecdhSecret, keyInfo, 32);

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cekInfo = TEXT_ENCODER.encode("Content-Encoding: aes128gcm\0");
  const nonceInfo = TEXT_ENCODER.encode("Content-Encoding: nonce\0");

  const cekBytes = await hkdf(salt, ikm, cekInfo, 16);
  const nonceBytes = await hkdf(salt, ikm, nonceInfo, 12);

  const cek = await crypto.subtle.importKey(
    "raw",
    cekBytes as BufferSource,
    { name: "AES-GCM" },
    false,
    ["encrypt"]
  );

  // Single final record delimiter byte 0x02 per RFC 8188
  const paddedPlaintext = concatBytes(plaintext, new Uint8Array([0x02]));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonceBytes as BufferSource },
      cek,
      paddedPlaintext as BufferSource
    )
  );

  const rs = 4096;
  const header = new Uint8Array(16 + 4 + 1 + asPublicBytes.length);
  header.set(salt, 0);
  const view = new DataView(header.buffer);
  view.setUint32(16, rs, false);
  header[20] = asPublicBytes.length;
  header.set(asPublicBytes, 21);

  return concatBytes(header, ciphertext);
}

/**
 * Produces a URL-safe RFC 8030 `Topic` header (<= 32 base64url chars) so push
 * services coalesce retries of the exact same timer alert.
 */
async function buildPushTopic(timerId: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", TEXT_ENCODER.encode(timerId))
  );
  return base64UrlEncode(digest.subarray(0, 18));
}

export function validatePushSubscriptionInput(sub: unknown): sub is PushSubscriptionData {
  if (!sub || typeof sub !== "object") return false;
  const candidate = sub as Partial<PushSubscriptionData>;
  if (typeof candidate.endpoint !== "string" || !isAllowedPushEndpoint(candidate.endpoint)) {
    return false;
  }
  if (!candidate.keys || typeof candidate.keys !== "object") return false;
  const { p256dh, auth } = candidate.keys;
  if (typeof p256dh !== "string" || typeof auth !== "string") return false;
  try {
    const pub = base64UrlDecode(p256dh);
    const sec = base64UrlDecode(auth);
    return pub.length === 65 && pub[0] === 0x04 && sec.length === 16;
  } catch {
    return false;
  }
}

export async function sendWebPushNotification(
  options: SendWebPushOptions
): Promise<SendWebPushResult> {
  const {
    subscription,
    payload,
    vapidPublicKey,
    vapidPrivateKey,
    vapidSubject,
    ttlSeconds = 300,
    urgency = "high",
    fetchImpl = fetch,
  } = options;

  if (!validatePushSubscriptionInput(subscription)) {
    return { ok: false, status: 400, expired: true, error: "Invalid push subscription." };
  }
  if (!validateVapidSubject(vapidSubject)) {
    return {
      ok: false,
      status: 500,
      expired: false,
      error: "Invalid VAPID_SUBJECT (must be mailto: or https:// non-localhost URL).",
    };
  }

  const endpointUrl = new URL(subscription.endpoint);
  const audience = endpointUrl.origin;

  const plaintext = TEXT_ENCODER.encode(JSON.stringify(payload));
  const encryptedBody = await encryptWebPushPayload(
    plaintext,
    subscription.keys.p256dh,
    subscription.keys.auth
  );
  const jwt = await createVapidJwt({
    audience,
    subject: vapidSubject.trim(),
    vapidPublicKey: vapidPublicKey.trim(),
    vapidPrivateKey: vapidPrivateKey.trim(),
  });
  const topic = options.topic ?? (await buildPushTopic(payload.timerId));

  const timeoutMs =
    typeof options.timeoutMs === "number" && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? options.timeoutMs
      : 10_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetchImpl(subscription.endpoint, {
      method: "POST",
      headers: {
        Authorization: `vapid t=${jwt}, k=${vapidPublicKey.trim()}`,
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: String(Math.max(0, Math.min(86400, Math.floor(ttlSeconds)))),
        Urgency: urgency,
        Topic: topic.slice(0, 32),
      },
      body: encryptedBody as BodyInit,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }

  if (response.status >= 200 && response.status < 300) {
    return { ok: true, status: response.status, expired: false };
  }

  const expired = response.status === 404 || response.status === 410;
  let errorText = "";
  try {
    errorText = (await response.text()).slice(0, 300);
  } catch {
    // ignore body read error
  }
  return {
    ok: false,
    status: response.status,
    expired,
    error: errorText || `Push service returned HTTP ${response.status}`,
  };
}
