import { GoogleGenAI, type GenerateVideosOperation } from "@google/genai";
import { DEFAULT_VIDEO_PROMPT } from "../../shared/utils.ts";
import type { VideoData } from "../../shared/types.ts";
import { createVideo, getConfig, updateVideo } from "../db/queries.ts";
import {
  capturePageScreenshot,
  fetchPageMarkdown,
  screenshotObjectKey,
  videoObjectKey,
} from "./media.ts";

export interface VideoPipelineParams {
  videoId: string;
  url: string;
  prompt: string | null;
  parentId?: string | null;
  version?: number;
}

export interface VideoPipelineDeps {
  fetchFn?: typeof fetch;
  aiClient?: GoogleGenAI;
}

const INTERACTION_PREFIX = "interaction:";
const INTERACTIONS_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/interactions";

interface InteractionMediaPayload {
  type?: string;
  data?: string;
  uri?: string;
  mime_type?: string;
  mimeType?: string;
  video?: { data?: string; uri?: string; mime_type?: string };
}

interface InteractionApiResponse {
  id?: string;
  status?: string;
  error?: { message?: string } | string;
  output_video?: InteractionMediaPayload;
  outputs?: InteractionMediaPayload[];
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function base64ToUint8Array(rawBase64: string): Uint8Array {
  const cleaned = rawBase64.replace(/^data:[^;]+;base64,/, "").trim();
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function getSummaryModel(env: Env): string {
  return env.GEMINI_SUMMARY_MODEL?.trim() || "gemini-3.8-flash";
}

export function getVeoModel(env: Env): string {
  return env.VEO_MODEL?.trim() || "gemini-omni-1.2-flash";
}

export function isVeoModel(model: string): boolean {
  return /^veo-/i.test(model.trim());
}

function createGenAIClient(env: Env, override?: GoogleGenAI): GoogleGenAI {
  if (override) return override;
  if (!env.GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY is not configured");
  }
  return new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
}

function extractInteractionVideoSource(
  payload: InteractionApiResponse,
): { kind: "base64"; data: string } | { kind: "uri"; uri: string } | null {
  const candidates: InteractionMediaPayload[] = [];
  if (payload.output_video) {
    candidates.push(payload.output_video);
  }
  if (Array.isArray(payload.outputs)) {
    for (const out of payload.outputs) {
      if (out?.video) {
        candidates.push(out.video);
      }
      if (
        out?.type === "video" ||
        out?.mime_type?.startsWith("video/") ||
        out?.mimeType?.startsWith("video/") ||
        (!out?.type && (out?.data || out?.uri))
      ) {
        candidates.push(out);
      }
    }
  }

  for (const item of candidates) {
    if (typeof item.data === "string" && item.data.trim().length > 0) {
      return { kind: "base64", data: item.data };
    }
    if (typeof item.uri === "string" && item.uri.trim().length > 0) {
      return { kind: "uri", uri: item.uri.trim() };
    }
  }
  return null;
}

export async function startInteractionVideoGeneration(
  env: Env,
  params: {
    model: string;
    promptText: string;
    screenshotBytes?: Uint8Array;
  },
  deps: VideoPipelineDeps = {},
): Promise<{ operationId: string }> {
  const apiKey = env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured");
  }

  const fetchFn = deps.fetchFn ?? fetch;
  const input: Array<Record<string, unknown>> = [];
  if (params.screenshotBytes && params.screenshotBytes.byteLength > 0) {
    input.push({
      type: "image",
      data: uint8ArrayToBase64(params.screenshotBytes),
      mime_type: "image/png",
    });
  }
  input.push({
    type: "text",
    text: params.promptText,
  });

  const res = await fetchFn(INTERACTIONS_BASE_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify({
      model: params.model,
      input,
      response_modalities: ["video"],
      background: true,
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`Interactions API failed (${res.status}): ${errText}`);
  }

  const data = (await res.json()) as InteractionApiResponse;
  if (!data.id) {
    throw new Error("Interactions API did not return an interaction id");
  }

  return { operationId: `${INTERACTION_PREFIX}${data.id}` };
}

async function storeVideoResponseToR2(
  env: Env,
  videoId: string,
  videoResponse: Response,
): Promise<void> {
  const key = videoObjectKey(videoId);
  const httpMetadata = {
    contentType: "video/mp4",
    cacheControl: "public, max-age=31536000, immutable",
  };
  const contentLength = videoResponse.headers.get("Content-Length");
  if (videoResponse.body && contentLength && /^\d+$/.test(contentLength)) {
    await env.MEDIA_BUCKET.put(key, videoResponse.body, { httpMetadata });
    return;
  }
  const videoBuffer = await videoResponse.arrayBuffer();
  await env.MEDIA_BUCKET.put(key, videoBuffer, { httpMetadata });
}

/**
 * Unified pipeline for both new video generation and versioned remixes/reprocessing.
 * Fetches markdown & screenshot via Service Bindings, summarizes with Gemini,
 * stores the screenshot in R2, inserts the D1 row, and starts async video generation.
 */
export async function runVideoPipeline(
  env: Env,
  params: VideoPipelineParams,
  deps: VideoPipelineDeps = {},
): Promise<void> {
  const { videoId, url, prompt, parentId = null, version = 1 } = params;
  let createdRecord = false;

  try {
    let actualPrompt = prompt?.trim() || "";
    if (!actualPrompt) {
      const configPrompt = await getConfig(env.DB, "default_video_prompt");
      actualPrompt = configPrompt || DEFAULT_VIDEO_PROMPT;
    }

    const [{ title, markdown }, screenshotBytes] = await Promise.all([
      fetchPageMarkdown(env, url),
      capturePageScreenshot(env, url),
    ]);

    const screenshotUrl = `/api/videos/screenshot/${videoId}`;
    if (screenshotBytes.byteLength > 0) {
      await env.MEDIA_BUCKET.put(screenshotObjectKey(videoId), screenshotBytes, {
        httpMetadata: {
          contentType: "image/png",
          cacheControl: "public, max-age=31536000, immutable",
        },
      });
    }

    const ai = createGenAIClient(env, deps.aiClient);
    const summaryPrompt = `Please create a concise, engaging summary of the following web page content. Focus on the key points and make it suitable for a short video overview:\n\n${markdown}`;

    const summaryResult = await ai.models.generateContent({
      model: getSummaryModel(env),
      contents: summaryPrompt,
    });
    const summary = summaryResult.text?.trim() || title;

    await createVideo(env.DB, {
      id: videoId,
      url,
      title,
      summary,
      screenshotUrl,
      videoUrl: null,
      status: "processing",
      prompt: actualPrompt,
      error: null,
      veoOperationId: null,
      parentId,
      version,
    });
    createdRecord = true;

    const videoModel = getVeoModel(env);
    const combinedPrompt = `${actualPrompt}\n\n${summary}`;
    let operationId: string;

    if (isVeoModel(videoModel)) {
      const image =
        screenshotBytes.byteLength > 0
          ? {
              imageBytes: uint8ArrayToBase64(screenshotBytes),
              mimeType: "image/png",
            }
          : undefined;

      const operation = await ai.models.generateVideos({
        model: videoModel,
        prompt: combinedPrompt,
        image,
      });

      if (!operation.name) {
        throw new Error("Veo API did not return an operation name");
      }
      operationId = operation.name;
    } else {
      const started = await startInteractionVideoGeneration(
        env,
        {
          model: videoModel,
          promptText: combinedPrompt,
          screenshotBytes,
        },
        deps,
      );
      operationId = started.operationId;
    }

    await updateVideo(env.DB, videoId, {
      veoOperationId: operationId,
    });

    console.log(
      JSON.stringify({
        message: "video pipeline started generation",
        videoId,
        model: videoModel,
        version,
        parentId,
        operationId,
      }),
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(
      JSON.stringify({
        message: "video pipeline failed",
        videoId,
        url,
        error: message,
      }),
    );

    if (createdRecord) {
      await updateVideo(env.DB, videoId, {
        status: "failed",
        error: message,
      }).catch(() => undefined);
    } else {
      await createVideo(env.DB, {
        id: videoId,
        url,
        title: (() => {
          try {
            return new URL(url).hostname;
          } catch {
            return url;
          }
        })(),
        summary: "Video generation failed before summary completed.",
        screenshotUrl: `/api/videos/screenshot/${videoId}`,
        videoUrl: null,
        status: "failed",
        prompt: prompt ?? null,
        error: message,
        veoOperationId: null,
        parentId,
        version,
      }).catch(() => undefined);
    }
  }
}

/**
 * Poll a single `processing` video (either Gemini Interactions API `interaction:<id>`
 * or legacy Veo operation name) and store the finished MP4 in R2.
 */
export async function checkVeoOperationStatus(
  env: Env,
  video: VideoData,
  deps: VideoPipelineDeps = {},
): Promise<VideoData | null> {
  if (!video.veoOperationId) {
    return null;
  }

  const fetchFn = deps.fetchFn ?? fetch;

  if (video.veoOperationId.startsWith(INTERACTION_PREFIX)) {
    const apiKey = env.GEMINI_API_KEY ?? "";
    const interactionId = video.veoOperationId.slice(INTERACTION_PREFIX.length);
    const pollRes = await fetchFn(
      `${INTERACTIONS_BASE_URL}/${encodeURIComponent(interactionId)}`,
      {
        headers: {
          "x-goog-api-key": apiKey,
        },
      },
    );

    if (!pollRes.ok) {
      const errText = await pollRes.text().catch(() => pollRes.statusText);
      throw new Error(
        `Failed to poll interaction (${pollRes.status}): ${errText}`,
      );
    }

    const data = (await pollRes.json()) as InteractionApiResponse;
    const status = String(data.status ?? "").toLowerCase();

    if (status === "failed" || status === "cancelled" || status === "canceled" || status === "error") {
      const errMsg =
        typeof data.error === "string"
          ? data.error
          : data.error?.message || `Interaction ended with status: ${status}`;
      await updateVideo(env.DB, video.id, {
        status: "failed",
        error: errMsg,
      });
      return null;
    }

    if (status !== "completed") {
      return null;
    }

    const source = extractInteractionVideoSource(data);
    if (!source) {
      await updateVideo(env.DB, video.id, {
        status: "failed",
        error: "Interaction completed without video output",
      });
      return null;
    }

    if (source.kind === "base64") {
      const mp4Bytes = base64ToUint8Array(source.data);
      await env.MEDIA_BUCKET.put(videoObjectKey(video.id), mp4Bytes, {
        httpMetadata: {
          contentType: "video/mp4",
          cacheControl: "public, max-age=31536000, immutable",
        },
      });
    } else {
      const videoResponse = await fetchFn(source.uri, {
        headers: { "x-goog-api-key": apiKey },
      });
      if (!videoResponse.ok) {
        const errText = await videoResponse.text().catch(() => videoResponse.statusText);
        throw new Error(
          `Failed to download interaction video (${videoResponse.status}): ${errText}`,
        );
      }
      await storeVideoResponseToR2(env, video.id, videoResponse);
    }

    const newVideoUrl = `/api/videos/actual/${video.id}`;
    await updateVideo(env.DB, video.id, {
      status: "completed",
      videoUrl: newVideoUrl,
    });

    return {
      ...video,
      status: "completed",
      videoUrl: newVideoUrl,
      updatedAt: new Date().toISOString(),
    };
  }

  // Legacy Veo operation polling fallback (for veo-* models)
  const ai = createGenAIClient(env, deps.aiClient);
  const op: GenerateVideosOperation = {
    name: video.veoOperationId,
  };

  const operation = await ai.operations.getVideosOperation({
    operation: op,
  });

  if (!operation || !operation.done) {
    return null;
  }

  const generatedUri = operation.response?.generatedVideos?.[0]?.video?.uri;
  if (!generatedUri) {
    await updateVideo(env.DB, video.id, {
      status: "failed",
      error: "Veo operation completed without a video URI",
    });
    return null;
  }

  const videoResponse = await fetchFn(generatedUri, {
    headers: {
      "x-goog-api-key": env.GEMINI_API_KEY ?? "",
    },
  });

  if (!videoResponse.ok) {
    const errText = await videoResponse.text().catch(() => videoResponse.statusText);
    throw new Error(
      `Failed to download Veo video (${videoResponse.status}): ${errText}`,
    );
  }

  await storeVideoResponseToR2(env, video.id, videoResponse);

  const newVideoUrl = `/api/videos/actual/${video.id}`;
  await updateVideo(env.DB, video.id, {
    status: "completed",
    videoUrl: newVideoUrl,
  });

  return {
    ...video,
    status: "completed",
    videoUrl: newVideoUrl,
    updatedAt: new Date().toISOString(),
  };
}
