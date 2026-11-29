import { describe, expect, it, vi } from "vitest";
import type { GoogleGenAI } from "@google/genai";
import type { VideoData } from "../src/shared/types.ts";
import {
  checkVeoOperationStatus,
  getVeoModel,
  startInteractionVideoGeneration,
} from "../src/worker/services/video-pipeline.ts";

function createHarness() {
  const dbUpdates: Array<{ sql: string; args: unknown[] }> = [];
  const r2Puts: Array<{ key: string; bytes: Uint8Array; contentType?: string }> = [];

  const env = {
    GEMINI_API_KEY: "test-gemini-key",
    GEMINI_SUMMARY_MODEL: "gemini-3.8-flash",
    VEO_MODEL: "gemini-omni-1.2-flash",
    DB: {
      prepare(sql: string) {
        return {
          bind(...args: unknown[]) {
            return {
              async run() {
                dbUpdates.push({ sql, args });
                return { meta: { changes: 1 } };
              },
              async first() {
                return null;
              },
              async all() {
                return { results: [] };
              },
            };
          },
        };
      },
    },
    MEDIA_BUCKET: {
      async put(
        key: string,
        body: ArrayBuffer | Uint8Array | ReadableStream,
        opts?: { httpMetadata?: { contentType?: string } },
      ) {
        let bytes: Uint8Array;
        if (body instanceof Uint8Array) {
          bytes = body;
        } else if (body instanceof ArrayBuffer) {
          bytes = new Uint8Array(body);
        } else {
          const buf = await new Response(body).arrayBuffer();
          bytes = new Uint8Array(buf);
        }
        r2Puts.push({ key, bytes, contentType: opts?.httpMetadata?.contentType });
        return {};
      },
    },
  } as unknown as Env;

  return { env, dbUpdates, r2Puts };
}

function makeVideo(veoOperationId: string): VideoData {
  return {
    id: "vid-test-1",
    url: "https://example.com/post",
    title: "Test Post",
    summary: "Summary",
    screenshotUrl: "/api/videos/screenshot/vid-test-1",
    videoUrl: null,
    status: "processing",
    createdAt: "2026-11-29 12:00:00",
    updatedAt: "2026-11-29 12:00:00",
    veoOperationId,
  };
}

describe("gemini-omni-1.2-flash Interactions API video pipeline", () => {
  it("defaults getVeoModel to gemini-omni-1.2-flash", () => {
    const { env } = createHarness();
    expect(getVeoModel(env)).toBe("gemini-omni-1.2-flash");
    expect(getVeoModel({} as Env)).toBe("gemini-omni-1.2-flash");
  });

  it("creates an async background video interaction with image + text input", async () => {
    const { env } = createHarness();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe("https://generativelanguage.googleapis.com/v1beta/interactions");
      expect(init?.method).toBe("POST");
      const headers = init?.headers as Record<string, string>;
      expect(headers["x-goog-api-key"]).toBe("test-gemini-key");

      const body = JSON.parse(String(init?.body)) as {
        model: string;
        input: Array<{ type: string; data?: string; mime_type?: string; text?: string }>;
        response_modalities: string[];
        background: boolean;
      };
      expect(body.model).toBe("gemini-omni-1.2-flash");
      expect(body.response_modalities).toEqual(["video"]);
      expect(body.background).toBe(true);
      expect(body.input).toHaveLength(2);
      expect(body.input[0].type).toBe("image");
      expect(body.input[0].mime_type).toBe("image/png");
      expect(body.input[1]).toEqual({ type: "text", text: "Make a cool video" });

      return new Response(JSON.stringify({ id: "int_abc123", status: "in_progress" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const result = await startInteractionVideoGeneration(
      env,
      {
        model: "gemini-omni-1.2-flash",
        promptText: "Make a cool video",
        screenshotBytes: new Uint8Array([1, 2, 3, 4]),
      },
      { fetchFn: fetchMock as unknown as typeof fetch },
    );

    expect(result.operationId).toBe("interaction:int_abc123");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns null while interaction is in_progress", async () => {
    const { env, dbUpdates, r2Puts } = createHarness();
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ id: "int_1", status: "in_progress" }), { status: 200 }),
    );

    const updated = await checkVeoOperationStatus(
      env,
      makeVideo("interaction:int_1"),
      { fetchFn: fetchMock as unknown as typeof fetch },
    );
    expect(updated).toBeNull();
    expect(dbUpdates).toHaveLength(0);
    expect(r2Puts).toHaveLength(0);
  });

  it("stores decoded base64 MP4 from output_video into R2 and marks completed", async () => {
    const { env, dbUpdates, r2Puts } = createHarness();
    const sampleMp4 = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]);
    const b64 = btoa(String.fromCharCode(...sampleMp4));

    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          id: "int_2",
          status: "completed",
          output_video: { data: b64, mime_type: "video/mp4" },
        }),
        { status: 200 },
      ),
    );

    const updated = await checkVeoOperationStatus(
      env,
      makeVideo("interaction:int_2"),
      { fetchFn: fetchMock as unknown as typeof fetch },
    );

    expect(updated?.status).toBe("completed");
    expect(updated?.videoUrl).toBe("/api/videos/actual/vid-test-1");
    expect(r2Puts).toHaveLength(1);
    expect(r2Puts[0].key).toBe("videos/vid-test-1.mp4");
    expect(Array.from(r2Puts[0].bytes)).toEqual(Array.from(sampleMp4));
    expect(dbUpdates.some((u) => u.args.includes("completed"))).toBe(true);
  });

  it("downloads video URI from outputs[] into R2 when completed", async () => {
    const { env, r2Puts } = createHarness();
    const sampleMp4 = new Uint8Array([1, 2, 3, 4, 5, 6]);

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/v1beta/interactions/int_3")) {
        return new Response(
          JSON.stringify({
            id: "int_3",
            status: "COMPLETED",
            outputs: [{ type: "video", uri: "https://storage.example.com/video.mp4" }],
          }),
          { status: 200 },
        );
      }
      expect(url).toBe("https://storage.example.com/video.mp4");
      return new Response(sampleMp4, {
        status: 200,
        headers: { "Content-Length": String(sampleMp4.byteLength) },
      });
    });

    const updated = await checkVeoOperationStatus(
      env,
      makeVideo("interaction:int_3"),
      { fetchFn: fetchMock as unknown as typeof fetch },
    );

    expect(updated?.status).toBe("completed");
    expect(r2Puts).toHaveLength(1);
    expect(Array.from(r2Puts[0].bytes)).toEqual(Array.from(sampleMp4));
  });

  it("marks D1 video as failed when interaction fails or is cancelled", async () => {
    const { env, dbUpdates, r2Puts } = createHarness();
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          id: "int_fail",
          status: "failed",
          error: { message: "Safety filter triggered" },
        }),
        { status: 200 },
      ),
    );

    const updated = await checkVeoOperationStatus(
      env,
      makeVideo("interaction:int_fail"),
      { fetchFn: fetchMock as unknown as typeof fetch },
    );

    expect(updated).toBeNull();
    expect(r2Puts).toHaveLength(0);
    expect(dbUpdates).toHaveLength(1);
    expect(dbUpdates[0].args).toContain("failed");
    expect(dbUpdates[0].args).toContain("Safety filter triggered");
  });

  it("preserves legacy Veo operation polling fallback", async () => {
    const { env, r2Puts } = createHarness();
    const sampleMp4 = new Uint8Array([9, 8, 7, 6]);

    const mockAi = {
      operations: {
        getVideosOperation: vi.fn(async () => ({
          done: true,
          response: {
            generatedVideos: [{ video: { uri: "https://veo.example.com/out.mp4" } }],
          },
        })),
      },
    } as unknown as GoogleGenAI;

    const fetchMock = vi.fn(async () => new Response(sampleMp4, { status: 200 }));

    const updated = await checkVeoOperationStatus(
      env,
      makeVideo("models/veo-3.1-fast-generate-001/operations/op123"),
      { aiClient: mockAi, fetchFn: fetchMock as unknown as typeof fetch },
    );

    expect(updated?.status).toBe("completed");
    expect(r2Puts).toHaveLength(1);
    expect(r2Puts[0].key).toBe("videos/vid-test-1.mp4");
  });
});
