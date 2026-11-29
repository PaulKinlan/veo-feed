import { describe, expect, it } from "vitest";
import { generateId, truncateText, validatePublicUrl } from "../src/shared/utils.ts";

describe("validatePublicUrl (SSRF protection)", () => {
  it("accepts valid public http/https URLs", () => {
    expect(validatePublicUrl("https://example.com/article?id=1")).toEqual({
      ok: true,
      url: "https://example.com/article?id=1",
    });
    expect(validatePublicUrl("http://news.ycombinator.com")).toEqual({
      ok: true,
      url: "http://news.ycombinator.com/",
    });
  });

  it("rejects non-http protocols and embedded credentials", () => {
    expect(validatePublicUrl("file:///etc/passwd").ok).toBe(false);
    expect(validatePublicUrl("javascript:alert(1)").ok).toBe(false);
    expect(validatePublicUrl("https://user:pass@example.com").ok).toBe(false);
  });

  it("blocks localhost, .internal, and private IP ranges", () => {
    expect(validatePublicUrl("http://localhost:8787").ok).toBe(false);
    expect(validatePublicUrl("http://127.0.0.1/admin").ok).toBe(false);
    expect(validatePublicUrl("http://169.254.169.254/latest/meta-data").ok).toBe(false);
    expect(validatePublicUrl("http://10.0.0.5/secret").ok).toBe(false);
    expect(validatePublicUrl("http://192.168.1.1/").ok).toBe(false);
    expect(validatePublicUrl("http://172.16.5.4/").ok).toBe(false);
    expect(validatePublicUrl("http://service.internal/").ok).toBe(false);
    expect(validatePublicUrl("http://[::1]/").ok).toBe(false);
  });
});

describe("shared utilities", () => {
  it("generates unique 18-char IDs", () => {
    const a = generateId();
    const b = generateId();
    expect(a).toHaveLength(18);
    expect(b).toHaveLength(18);
    expect(a).not.toBe(b);
  });

  it("truncates long strings cleanly", () => {
    expect(truncateText("hello", 10)).toBe("hello");
    expect(truncateText("hello world again", 11)).toBe("hello world...");
  });
});
