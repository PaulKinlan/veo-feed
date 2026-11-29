import { describe, expect, it } from "vitest";
import { createApp } from "../src/worker/index.ts";
import { createSessionToken, SESSION_COOKIE_NAME } from "../src/worker/lib/auth.ts";

function createMockDb() {
  const sampleVideo = {
    id: "vid-1",
    url: "https://example.com/story",
    title: "Example Story",
    summary: "A concise summary",
    screenshot_url: "/api/videos/screenshot/vid-1",
    video_url: "/api/videos/actual/vid-1",
    status: "completed",
    prompt: "Make it punchy",
    error: null,
    created_at: "2026-03-29 21:00:38",
    updated_at: "2026-03-29 21:01:00",
    veo_operation_id: null,
    parent_id: null,
    version: 1,
  };

  return {
    prepare(sql: string) {
      let boundArgs: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          boundArgs = args;
          return stmt;
        },
        async first<T>() {
          if (sql.includes("SELECT 1 AS ok")) return { ok: 1 } as T;
          if (sql.includes("COUNT(*) AS cnt")) return { cnt: 1 } as T;
          if (sql.includes("COALESCE(SUM(CASE")) {
            return { total: 1203, completed: 1158, processing: 0, failed: 45, remixes: 0 } as T;
          }
          if (sql.includes("FROM tiktok_videos_1 WHERE id = ?")) {
            return (boundArgs[0] === "vid-1" ? sampleVideo : null) as T;
          }
          if (sql.includes("FROM app_config")) {
            return { value: "Default prompt from DB" } as T;
          }
          return null;
        },
        async all<T>() {
          if (sql.includes("FROM tiktok_videos_1")) {
            return { results: [sampleVideo] as T[] };
          }
          return { results: [] as T[] };
        },
        async run() {
          return { meta: { changes: 1 } };
        },
      };
      return stmt;
    },
  };
}

function createMockR2() {
  const bytes = new Uint8Array(4096);
  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 256;
  const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

  const store = new Map<string, { data: Uint8Array; type: string }>([
    ["videos/vid-1.mp4", { data: bytes, type: "video/mp4" }],
    ["screenshots/vid-1.png", { data: pngBytes, type: "image/png" }],
  ]);

  return {
    async head(key: string) {
      const entry = store.get(key);
      if (!entry) return null;
      return {
        size: entry.data.byteLength,
        httpEtag: `"etag-${key}"`,
        writeHttpMetadata(h: Headers) {
          h.set("Content-Type", entry.type);
        },
      };
    },
    async get(key: string, opts?: { range?: { offset: number; length: number } }) {
      const entry = store.get(key);
      if (!entry) return null;
      const slice = opts?.range
        ? entry.data.subarray(opts.range.offset, opts.range.offset + opts.range.length)
        : entry.data;
      return {
        size: slice.byteLength,
        httpEtag: `"etag-${key}"`,
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(slice);
            controller.close();
          },
        }),
        writeHttpMetadata(h: Headers) {
          h.set("Content-Type", entry.type);
        },
      };
    },
    async put() {
      return {};
    },
    async delete() {
      return;
    },
  };
}

function createMockEnv() {
  return {
    DB: createMockDb(),
    MEDIA_BUCKET: createMockR2(),
    ADMIN_PASSWORD: "test-admin-password",
    GEMINI_API_KEY: "test-gemini-key",
    GEMINI_SUMMARY_MODEL: "gemini-3.8-flash",
    VEO_MODEL: "veo-3.1-fast-generate-001",
    ASSETS: {
      fetch: async () => new Response("<html>ok</html>", { status: 200 }),
    },
  } as unknown as Env;
}

describe("veo-feed worker API routes", () => {
  const app = createApp();

  it("GET /health reports db, r2, and verified models", async () => {
    const env = createMockEnv();
    const res = await app.fetch(new Request("https://veo-feed.example/health"), env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; models: { summary: string } };
    expect(body.ok).toBe(true);
    expect(body.models.summary).toBe("gemini-3.8-flash");
  });

  it("GET /api/videos returns videos and total count", async () => {
    const env = createMockEnv();
    const res = await app.fetch(new Request("https://veo-feed.example/api/videos"), env);
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Total-Count")).toBe("1203");
    const body = (await res.json()) as { videos: Array<{ id: string }>; counts: { total: number } };
    expect(body.videos).toHaveLength(1);
    expect(body.counts.total).toBe(1203);
  });

  it("serves R2 video with 200, 206 Partial Content, and 416", async () => {
    const env = createMockEnv();

    const fullRes = await app.fetch(
      new Request("https://veo-feed.example/api/videos/actual/vid-1"),
      env,
    );
    expect(fullRes.status).toBe(200);
    expect(fullRes.headers.get("Accept-Ranges")).toBe("bytes");
    expect(fullRes.headers.get("Content-Type")).toBe("video/mp4");

    const rangeRes = await app.fetch(
      new Request("https://veo-feed.example/api/videos/actual/vid-1", {
        headers: { Range: "bytes=0-1023" },
      }),
      env,
    );
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers.get("Content-Range")).toBe("bytes 0-1023/4096");
    expect(rangeRes.headers.get("Content-Length")).toBe("1024");
    const buf = new Uint8Array(await rangeRes.arrayBuffer());
    expect(buf.byteLength).toBe(1024);

    const badRangeRes = await app.fetch(
      new Request("https://veo-feed.example/api/videos/actual/vid-1", {
        headers: { Range: "bytes=99999-100000" },
      }),
      env,
    );
    expect(badRangeRes.status).toBe(416);
  });

  it("serves R2 PNG screenshots", async () => {
    const env = createMockEnv();
    const res = await app.fetch(
      new Request("https://veo-feed.example/api/videos/screenshot/vid-1"),
      env,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
  });

  it("gates /api/admin/* behind timing-safe cookie session auth", async () => {
    const env = createMockEnv();

    const unauth = await app.fetch(
      new Request("https://veo-feed.example/api/admin/prompt"),
      env,
    );
    expect(unauth.status).toBe(401);

    const loginRes = await app.fetch(
      new Request("https://veo-feed.example/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: "test-admin-password" }),
      }),
      env,
    );
    expect(loginRes.status).toBe(200);
    const setCookie = loginRes.headers.get("Set-Cookie") || "";
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");

    const token = await createSessionToken("test-admin-password");
    const authedPrompt = await app.fetch(
      new Request("https://veo-feed.example/api/admin/prompt", {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}` },
      }),
      env,
    );
    expect(authedPrompt.status).toBe(200);
  });

  it("blocks SSRF URLs on POST /api/videos/generate", async () => {
    const env = createMockEnv();
    const token = await createSessionToken("test-admin-password");

    const res = await app.fetch(
      new Request("https://veo-feed.example/api/videos/generate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
        },
        body: JSON.stringify({ url: "http://169.254.169.254/latest/meta-data" }),
      }),
      env,
    );
    expect(res.status).toBe(400);
  });
});
