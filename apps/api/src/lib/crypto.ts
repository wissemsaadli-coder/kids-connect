import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';
import { env } from '../config/env.js';

/**
 * Two keys derived from one master key: one encrypts (AES-256-GCM), the
 * other makes lookup hashes (HMAC-SHA256), so a value can be found by
 * equality without storing it in clear.
 */
const master = env.DATA_ENCRYPTION_KEY
  ? Buffer.from(env.DATA_ENCRYPTION_KEY, 'base64')
  : Buffer.from(hkdfSync('sha256', env.JWT_ACCESS_SECRET, 'kc-dev', 'kc-data-key', 32));
const encKey = Buffer.from(hkdfSync('sha256', master, '', 'kc-encrypt-v1', 32));
const macKey = Buffer.from(hkdfSync('sha256', master, '', 'kc-lookup-v1', 32));
const urlKey = Buffer.from(hkdfSync('sha256', master, '', 'kc-signed-url-v1', 32));

/** Returns "v1.iv.tag.ciphertext" (base64url parts). */
export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encKey, iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return ['v1', iv, cipher.getAuthTag(), data]
    .map((p) => (typeof p === 'string' ? p : p.toString('base64url')))
    .join('.');
}

export function decrypt(payload: string): string {
  const [v, iv, tag, data] = payload.split('.');
  if (v !== 'v1' || !iv || !tag || !data) throw new Error('Unsupported ciphertext');
  const decipher = createDecipheriv('aes-256-gcm', encKey, Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(data, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}

export function lookupHash(value: string): string {
  return createHmac('sha256', macKey).update(value).digest('base64url');
}

/** Uniformly random string from an alphabet (no modulo bias). */
export function randomString(alphabet: string, length: number): string {
  let out = '';
  for (let i = 0; i < length; i += 1) out += alphabet[randomInt(alphabet.length)];
  return out;
}

/**
 * Short-lived signed token "id.expiresAt.mac" for a file URL, so <img> and
 * <video> can load private media without the access token in the URL.
 */
export function signUrlToken(id: string, ttlSeconds: number, now = Date.now()): string {
  const exp = Math.floor(now / 1000) + ttlSeconds;
  const mac = createHmac('sha256', urlKey).update(`${id}.${exp}`).digest('base64url');
  return `${id}.${exp}.${mac}`;
}

/** Returns the id if the token is genuine and not expired. */
export function verifyUrlToken(token: string, now = Date.now()): string | undefined {
  const [id, exp, mac] = token.split('.');
  if (!id || !exp || !mac || !/^\d{1,12}$/.test(exp)) return undefined;
  if (Number(exp) * 1000 < now) return undefined;
  // Compare the exact text: different base64url spellings can decode to the same bytes.
  const expected = Buffer.from(
    createHmac('sha256', urlKey).update(`${id}.${exp}`).digest('base64url'),
  );
  const given = Buffer.from(mac);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return undefined;
  return id;
}
