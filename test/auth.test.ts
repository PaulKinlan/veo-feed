import { describe, expect, it } from "vitest";
import {
  buildClearSessionCookieHeader,
  buildSessionCookieHeader,
  createSessionToken,
  extractCookie,
  isAuthenticatedAdmin,
  SESSION_COOKIE_NAME,
  timingSafeEqualStrings,
  verifySessionToken,
} from "../src/worker/lib/auth.ts";

describe("timingSafeEqualStrings", () => {
  it("matches identical strings and rejects mismatched strings", async () => {
    expect(await timingSafeEqualStrings("super-secret", "super-secret")).toBe(true);
    expect(await timingSafeEqualStrings("super-secret", "wrong")).toBe(false);
    expect(await timingSafeEqualStrings("super-secret", "super-secreT")).toBe(false);
  });
});

describe("signed session cookies", () => {
  const password = "correct-horse-battery-staple";

  it("creates and verifies a valid HMAC session token", async () => {
    const now = 1_700_000_000_000;
    const token = await createSessionToken(password, now);
    expect(await verifySessionToken(token, password, now + 1000)).toBe(true);
    expect(await verifySessionToken(token, "wrong-password", now + 1000)).toBe(false);
    expect(await verifySessionToken(token, password, now + 1000 * 60 * 60 * 24 * 8)).toBe(false);
  });

  it("extracts cookies and authenticates via cookie or Bearer header", async () => {
    const token = await createSessionToken(password);
    const cookieHeader = buildSessionCookieHeader(token, true);
    expect(cookieHeader).toContain("HttpOnly");
    expect(cookieHeader).toContain("SameSite=Lax");
    expect(cookieHeader).toContain("Secure");

    const parsed = extractCookie(`${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; other=1`, SESSION_COOKIE_NAME);
    expect(parsed).toBe(token);

    const cookieReq = new Request("https://example.com/api/admin/prompt", {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}` },
    });
    expect(await isAuthenticatedAdmin(cookieReq, password)).toEqual({ ok: true });

    const bearerReq = new Request("https://example.com/api/admin/prompt", {
      headers: { Authorization: `Bearer ${password}` },
    });
    expect(await isAuthenticatedAdmin(bearerReq, password)).toEqual({ ok: true });

    const badReq = new Request("https://example.com/api/admin/prompt");
    expect(await isAuthenticatedAdmin(badReq, password)).toEqual({
      ok: false,
      status: 401,
      error: "Unauthorized",
    });

    const cleared = buildClearSessionCookieHeader(true);
    expect(cleared).toContain("Max-Age=0");
  });
});
