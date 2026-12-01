import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
const purpose = Buffer.from("gnopulse-n8n-webhook-secret-v1");
function key(apiKey: string) {
  return Buffer.from(hkdfSync("sha256", Buffer.from(apiKey), purpose, Buffer.alloc(0), 32));
}
export function seal(secret: string, apiKey: string, endpoint: string) {
  const nonce = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key(apiKey), nonce);
  cipher.setAAD(Buffer.from(endpoint));
  const encrypted = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString("base64");
}
export function unseal(value: string, apiKey: string, endpoint: string) {
  const bytes = Buffer.from(value, "base64");
  if (bytes.length < 29) throw new Error("Webhook secret unavailable");
  const cipher = createDecipheriv("aes-256-gcm", key(apiKey), bytes.subarray(0, 12));
  cipher.setAAD(Buffer.from(endpoint));
  cipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString("utf8");
}
export function verify(
  secret: string,
  timestamp: unknown,
  signature: unknown,
  raw: unknown,
  now = Date.now() / 1000
) {
  if (
    !Buffer.isBuffer(raw) ||
    raw.length > 1048576 ||
    typeof timestamp !== "string" ||
    !/^\d{1,12}$/.test(timestamp) ||
    typeof signature !== "string" ||
    !secret
  )
    return false;
  if (Math.abs(now - Number(timestamp)) > 300) return false;
  const expected = createHmac("sha256", secret)
    .update(timestamp + ".")
    .update(raw)
    .digest();
  const candidates = signature.split(",").map((s) => s.trim());
  if (candidates.length > 2 || !candidates.every((s) => /^sha256=[0-9a-f]{64}$/.test(s)))
    return false;
  return candidates
    .map((s) => timingSafeEqual(expected, Buffer.from(s.slice(7), "hex")))
    .some(Boolean);
}
