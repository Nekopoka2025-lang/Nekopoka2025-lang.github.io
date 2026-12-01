/**
 * Hash a visitor IP with a server-side salt. The raw IP is never stored.
 */

export async function hashIp(ip, salt) {
  const material = `${salt || "missing-salt"}|${ip || "unknown"}`;
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(material));
  return hex(new Uint8Array(buf));
}

export function clientIp(request) {
  const cf = request.headers.get("CF-Connecting-IP");
  if (cf && cf.trim()) return cf.trim();
  const xff = request.headers.get("X-Forwarded-For");
  if (xff && xff.trim()) return xff.split(",")[0].trim();
  const real = request.headers.get("X-Real-IP");
  if (real && real.trim()) return real.trim();
  return "127.0.0.1";
}

export function timingSafeEqualString(a, b) {
  const enc = new TextEncoder();
  const left = enc.encode(String(a || ""));
  const right = enc.encode(String(b || ""));
  const len = Math.max(left.length, right.length);
  const l = new Uint8Array(len);
  const r = new Uint8Array(len);
  l.set(left);
  r.set(right);
  let diff = left.length ^ right.length;
  for (let i = 0; i < len; i++) diff |= l[i] ^ r[i];
  return diff === 0;
}

function hex(bytes) {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}
