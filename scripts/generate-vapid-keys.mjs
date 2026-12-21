#!/usr/bin/env node
/**
 * Generates a P-256 VAPID key pair for Web Push notifications using Web Crypto.
 * Run via: npm run vapid:generate
 */

function base64UrlEncode(bytes) {
  return Buffer.from(bytes)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

async function main() {
  const keyPair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"]
  );
  const rawPub = new Uint8Array(await crypto.subtle.exportKey("raw", keyPair.publicKey));
  const jwkPriv = await crypto.subtle.exportKey("jwk", keyPair.privateKey);

  const publicKey = base64UrlEncode(rawPub);
  const privateKey = jwkPriv.d;

  console.log("Generated VAPID key pair for CookBook Web Push:\n");
  console.log(`VAPID_PUBLIC_KEY="${publicKey}"`);
  console.log(`VAPID_PRIVATE_KEY="${privateKey}"`);
  console.log('VAPID_SUBJECT="mailto:you@yourdomain.com"\n');
  console.log("Cloudflare Workers secret commands:");
  console.log("  npx wrangler secret put VAPID_PUBLIC_KEY");
  console.log("  npx wrangler secret put VAPID_PRIVATE_KEY");
  console.log("  npx wrangler secret put VAPID_SUBJECT");
  console.log("\nNote: Apple APNs strictly requires VAPID_SUBJECT to be a valid mailto: or non-localhost https:// URL.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
