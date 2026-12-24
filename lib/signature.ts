import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

const HKDF_SALT = 'gnopulse-n8n-webhook-secret-v1';
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

export const MAX_BODY_BYTES = 1024 * 1024;
const MAX_CLOCK_SKEW_SECS = 300;

// Two while the endpoint secret is being rotated.
const MAX_SIGNATURES = 2;

function deriveKey(apiKey: string): Buffer {
  return Buffer.from(hkdfSync('sha256', apiKey, HKDF_SALT, '', 32));
}

export function seal(secret: string, apiKey: string, endpointId: string): string {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(apiKey), nonce);
  cipher.setAAD(Buffer.from(endpointId));
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64');
}

export function unseal(sealed: string, apiKey: string, endpointId: string): string {
  const bytes = Buffer.from(sealed, 'base64');
  if (bytes.length <= NONCE_BYTES + TAG_BYTES) {
    throw new Error('Webhook secret unavailable');
  }
  const nonce = bytes.subarray(0, NONCE_BYTES);
  const tag = bytes.subarray(NONCE_BYTES, NONCE_BYTES + TAG_BYTES);
  const encrypted = bytes.subarray(NONCE_BYTES + TAG_BYTES);

  const decipher = createDecipheriv('aes-256-gcm', deriveKey(apiKey), nonce);
  decipher.setAAD(Buffer.from(endpointId));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}

export function verify(
  secret: string,
  timestamp: unknown,
  signature: unknown,
  rawBody: unknown,
  now = Date.now() / 1000,
): boolean {
  if (!secret || !Buffer.isBuffer(rawBody) || rawBody.length > MAX_BODY_BYTES) {
    return false;
  }
  if (typeof timestamp !== 'string' || !/^\d{1,12}$/.test(timestamp)) {
    return false;
  }
  if (Math.abs(now - Number(timestamp)) > MAX_CLOCK_SKEW_SECS) {
    return false;
  }
  if (typeof signature !== 'string') {
    return false;
  }

  const candidates = signature.split(',').map(candidate => candidate.trim());
  if (
    candidates.length > MAX_SIGNATURES
    || !candidates.every(candidate => /^sha256=[0-9a-f]{64}$/.test(candidate))
  ) {
    return false;
  }

  const expected = createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest();
  return candidates
    .map(candidate => timingSafeEqual(expected, Buffer.from(candidate.slice(7), 'hex')))
    .includes(true);
}
