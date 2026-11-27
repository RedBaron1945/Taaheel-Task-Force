#!/usr/bin/env node
/**
 * Zero-dependency VAPID Keypair Generator (P-256 / ES256)
 * Usage: node tools/generate-vapid.mjs
 */

import { generateKeyPairSync } from 'node:crypto';

function b64u(buf) {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

const { publicKey, privateKey } = generateKeyPairSync('ec', {
  namedCurve: 'prime256v1'
});

const jwk = privateKey.export({ format: 'jwk' });
const x = Buffer.from(jwk.x, 'base64url');
const y = Buffer.from(jwk.y, 'base64url');

// Uncompressed EC point: 0x04 || x (32 bytes) || y (32 bytes)
const uncompressedPublic = Buffer.concat([Buffer.from([0x04]), x, y]);
const vapidPublicKey = b64u(uncompressedPublic);

console.log('\n=== مفاتيح VAPID المجانية لإشعارات الويب (Web Push) ===\n');
console.log('1) VAPID_PUBLIC_KEY (يوضع في Firestore settings/notifications -> vapidPublicKey وفي Cloudflare Worker):');
console.log(vapidPublicKey);
console.log('\n2) VAPID_PRIVATE_JWK (سر يوضع فقط في Cloudflare Worker عبر أمر: wrangler secret put VAPID_PRIVATE_JWK):');
console.log(JSON.stringify(jwk));
console.log('\n');
