import type { Context, Next } from "hono";

export const SESSION_COOKIE_NAME = "flickity_admin_session";
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

/** Constant-time string comparison via SHA-256 digests so lengths never leak. */
export async function timingSafeEqualStrings(a: string, b: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  const subtle = crypto.subtle as SubtleCrypto & {
    timingSafeEqual?: (
      left: ArrayBufferView | ArrayBuffer,
      right: ArrayBufferView | ArrayBuffer,
    ) => boolean;
  };
  if (typeof subtle.timingSafeEqual === "function") {
    return subtle.timingSafeEqual(hashA, hashB);
  }
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < bytesA.length; i++) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  const keyMaterial = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`flickity-session-v1:${secret}`),
  );
  return crypto.subtle.importKey(
    "raw",
    keyMaterial,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(str: string): Uint8Array | null {
  try {
    const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export async function createSessionToken(
  adminPassword: string,
  nowMs = Date.now(),
): Promise<string> {
  const exp = nowMs + SESSION_TTL_MS;
  const nonceBytes = new Uint8Array(16);
  crypto.getRandomValues(nonceBytes);
  const payload = `${exp}.${toBase64Url(nonceBytes)}`;
  const key = await importHmacKey(adminPassword);
  const sig = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)),
  );
  return `${payload}.${toBase64Url(sig)}`;
}

export async function verifySessionToken(
  token: string,
  adminPassword: string,
  nowMs = Date.now(),
): Promise<boolean> {
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [expStr, nonce, sigStr] = parts;
  if (!/^\d+$/.test(expStr) || !nonce || !sigStr) return false;

  const exp = Number(expStr);
  if (!Number.isSafeInteger(exp) || exp <= nowMs) return false;

  const sigBytes = fromBase64Url(sigStr);
  if (!sigBytes) return false;

  const payload = `${expStr}.${nonce}`;
  const key = await importHmacKey(adminPassword);
  return crypto.subtle.verify(
    "HMAC",
    key,
    sigBytes,
    new TextEncoder().encode(payload),
  );
}

export function extractCookie(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export function buildSessionCookieHeader(
  token: string,
  isSecure: boolean,
  maxAgeSeconds = Math.floor(SESSION_TTL_MS / 1000),
): string {
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isSecure) {
    attrs.push("Secure");
  }
  return attrs.join("; ");
}

export function buildClearSessionCookieHeader(isSecure: boolean): string {
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
  ];
  if (isSecure) {
    attrs.push("Secure");
  }
  return attrs.join("; ");
}

export async function isAuthenticatedAdmin(
  request: Request,
  adminPassword: string | undefined,
): Promise<{ ok: true } | { ok: false; status: 401 | 500; error: string }> {
  if (!adminPassword) {
    return { ok: false, status: 500, error: "Admin password not configured" };
  }

  // 1. Check signed HttpOnly cookie session
  const cookieToken = extractCookie(
    request.headers.get("Cookie") ?? undefined,
    SESSION_COOKIE_NAME,
  );
  if (cookieToken && (await verifySessionToken(cookieToken, adminPassword))) {
    return { ok: true };
  }

  // 2. Fallback: Authorization: Bearer <password> for CLI / programmatic callers
  const authHeader = request.headers.get("Authorization");
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const provided = authHeader.slice(7);
    if (provided && (await timingSafeEqualStrings(provided, adminPassword))) {
      return { ok: true };
    }
    return { ok: false, status: 401, error: "Invalid credentials" };
  }

  return { ok: false, status: 401, error: "Unauthorized" };
}

export async function requireAdmin(
  c: Context<{ Bindings: Env }>,
  next: Next,
): Promise<Response | void> {
  const auth = await isAuthenticatedAdmin(c.req.raw, c.env.ADMIN_PASSWORD);
  if (!auth.ok) {
    return c.json({ error: auth.error }, auth.status);
  }
  await next();
}
