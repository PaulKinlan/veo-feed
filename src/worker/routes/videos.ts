import { Hono } from "hono";
import type { GenerateVideoRequest, GenerateVideoResponse } from "../../shared/types.ts";
import { DEFAULT_VIDEO_PROMPT, generateId, validatePublicUrl } from "../../shared/utils.ts";
import {
  deleteVideo,
  getConfig,
  getProcessingVideos,
  getVideo,
  getVideoCounts,
  getVideoVersions,
  listVideos,
} from "../db/queries.ts";
import { requireAdmin } from "../lib/auth.ts";
import {
  screenshotObjectKey,
  serveR2Media,
  videoObjectKey,
} from "../services/media.ts";
import { runVideoPipeline } from "../services/video-pipeline.ts";

const videosRouter = new Hono<{ Bindings: Env }>();

function safeWaitUntil(
  ctx: ExecutionContext | undefined,
  promise: Promise<unknown>,
): void {
  if (ctx && typeof ctx.waitUntil === "function") {
    ctx.waitUntil(promise);
  }
}

videosRouter.get("/", async (c) => {
  try {
    const limit = Number.parseInt(c.req.query("limit") || "20", 10);
    const offset = Number.parseInt(c.req.query("offset") || "0", 10);
    const status = c.req.query("status") || "completed";
    const query = c.req.query("q") || undefined;
    const remixesOnly = c.req.query("remixes") === "1" || c.req.query("remixes") === "true";

    const [{ videos, total }, counts] = await Promise.all([
      listVideos(c.env.DB, {
        limit: Number.isNaN(limit) ? 20 : limit,
        offset: Number.isNaN(offset) ? 0 : offset,
        status,
        query,
        remixesOnly,
      }),
      getVideoCounts(c.env.DB),
    ]);

    c.header("X-Total-Count", String(counts.total));
    return c.json({
      videos,
      total,
      counts,
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        message: "failed to list videos",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return c.json({ error: "Failed to fetch videos" }, 500);
  }
});

videosRouter.post("/generate", requireAdmin, async (c) => {
  try {
    const body = (await c.req.json()) as GenerateVideoRequest;
    const urlCheck = validatePublicUrl(body.url || "");
    if (!urlCheck.ok) {
      return c.json({ error: urlCheck.error }, 400);
    }

    let prompt = body.prompt?.trim() || "";
    if (!prompt) {
      prompt = (await getConfig(c.env.DB, "default_video_prompt")) || DEFAULT_VIDEO_PROMPT;
    }

    const videoId = generateId();
    let execCtx: ExecutionContext | undefined;
    try {
      execCtx = c.executionCtx;
    } catch {
      execCtx = undefined;
    }

    safeWaitUntil(
      execCtx,
      runVideoPipeline(c.env, {
        videoId,
        url: urlCheck.url,
        prompt,
      }),
    );

    const response: GenerateVideoResponse = {
      id: videoId,
      status: "processing",
      message: "Video generation started",
    };
    return c.json(response, 202);
  } catch (error) {
    console.error(
      JSON.stringify({
        message: "failed to start video generation",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return c.json({ error: "Failed to start video generation" }, 500);
  }
});

videosRouter.post("/:id/remix", requireAdmin, async (c) => {
  try {
    const id = c.req.param("id");
    if (!id) {
      return c.json({ error: "Missing video ID" }, 400);
    }
    const original = await getVideo(c.env.DB, id);
    if (!original) {
      return c.json({ error: "Video not found" }, 404);
    }

    const body = (await c.req.json().catch(() => ({}))) as { prompt?: string };
    let prompt = body.prompt?.trim() || "";
    if (!prompt) {
      prompt =
        original.prompt?.trim() ||
        (await getConfig(c.env.DB, "default_video_prompt")) ||
        DEFAULT_VIDEO_PROMPT;
    }

    const parentId = original.parentId || original.id;
    const versions = await getVideoVersions(c.env.DB, parentId);
    const maxVersion = versions.reduce((acc, v) => Math.max(acc, v.version ?? 1), 1);
    const newVersion = maxVersion + 1;
    const newVideoId = generateId();

    let execCtx: ExecutionContext | undefined;
    try {
      execCtx = c.executionCtx;
    } catch {
      execCtx = undefined;
    }

    safeWaitUntil(
      execCtx,
      runVideoPipeline(c.env, {
        videoId: newVideoId,
        url: original.url,
        prompt,
        parentId,
        version: newVersion,
      }),
    );

    return c.json(
      {
        id: newVideoId,
        parentId,
        version: newVersion,
        status: "processing",
        message: `Started remix v${newVersion}`,
      },
      202,
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        message: "failed to remix video",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return c.json({ error: "Failed to remix video" }, 500);
  }
});

videosRouter.get("/actual/:id", async (c) => {
  const id = c.req.param("id");
  const video = await getVideo(c.env.DB, id);
  if (!video) {
    return c.json({ error: "Video not found" }, 404);
  }

  let execCtx: ExecutionContext | undefined;
  try {
    execCtx = c.executionCtx;
  } catch {
    execCtx = undefined;
  }

  return serveR2Media(c.req.raw, c.env, execCtx, {
    key: videoObjectKey(id),
    contentType: "video/mp4",
    fallbackPath: `/api/videos/actual/${id}`,
  });
});

videosRouter.get("/screenshot/:id", async (c) => {
  const id = c.req.param("id");
  const video = await getVideo(c.env.DB, id);
  if (!video) {
    return c.json({ error: "Video not found" }, 404);
  }

  let execCtx: ExecutionContext | undefined;
  try {
    execCtx = c.executionCtx;
  } catch {
    execCtx = undefined;
  }

  return serveR2Media(c.req.raw, c.env, execCtx, {
    key: screenshotObjectKey(id),
    contentType: "image/png",
    fallbackPath: `/api/videos/screenshot/${id}`,
  });
});

videosRouter.post("/poll", async (c) => {
  try {
    const processingVideos = await getProcessingVideos(c.env.DB);
    return c.json({
      message: `Found ${processingVideos.length} processing videos`,
      count: processingVideos.length,
      videos: processingVideos,
    });
  } catch (error) {
    return c.json(
      {
        error: "Failed to poll processing videos",
        details: error instanceof Error ? error.message : String(error),
      },
      500,
    );
  }
});

videosRouter.get("/:id", async (c) => {
  try {
    const id = c.req.param("id");
    const video = await getVideo(c.env.DB, id);
    if (!video) {
      return c.json({ error: "Video not found" }, 404);
    }
    const lineageRoot = video.parentId || video.id;
    const versions = await getVideoVersions(c.env.DB, lineageRoot);
    return c.json({ video, versions });
  } catch (error) {
    console.error(
      JSON.stringify({
        message: "failed to fetch video detail",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return c.json({ error: "Failed to fetch video" }, 500);
  }
});

videosRouter.delete("/:id", requireAdmin, async (c) => {
  try {
    const id = c.req.param("id");
    if (!id) {
      return c.json({ error: "Missing video ID" }, 400);
    }
    const deleted = await deleteVideo(c.env.DB, id);
    if (!deleted) {
      return c.json({ error: "Video not found" }, 404);
    }

    let execCtx: ExecutionContext | undefined;
    try {
      execCtx = c.executionCtx;
    } catch {
      execCtx = undefined;
    }
    safeWaitUntil(
      execCtx,
      Promise.all([
        c.env.MEDIA_BUCKET.delete(videoObjectKey(id)),
        c.env.MEDIA_BUCKET.delete(screenshotObjectKey(id)),
      ]),
    );

    return c.json({ message: "Video deleted successfully" });
  } catch (error) {
    console.error(
      JSON.stringify({
        message: "failed to delete video",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return c.json({ error: "Failed to delete video" }, 500);
  }
});

export default videosRouter;
