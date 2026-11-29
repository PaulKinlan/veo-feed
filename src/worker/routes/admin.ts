import { Hono } from "hono";
import { DEFAULT_VIDEO_PROMPT, generateId } from "../../shared/utils.ts";
import {
  getConfig,
  getRecentCronRuns,
  getVideo,
  getVideoCounts,
  getVideoVersions,
  listVideos,
  setConfig,
} from "../db/queries.ts";
import {
  buildClearSessionCookieHeader,
  buildSessionCookieHeader,
  createSessionToken,
  isAuthenticatedAdmin,
  requireAdmin,
  timingSafeEqualStrings,
} from "../lib/auth.ts";
import {
  runCleanupJob,
  runHackerNewsJob,
  runPollPendingJob,
} from "../services/cron.ts";
import { runVideoPipeline } from "../services/video-pipeline.ts";

const adminRouter = new Hono<{ Bindings: Env }>();

function isSecureRequest(req: Request): boolean {
  const url = new URL(req.url);
  return url.protocol === "https:" || req.headers.get("X-Forwarded-Proto") === "https";
}

adminRouter.get("/session", async (c) => {
  const auth = await isAuthenticatedAdmin(c.req.raw, c.env.ADMIN_PASSWORD);
  return c.json({ authenticated: auth.ok });
});

adminRouter.post("/login", async (c) => {
  const adminPassword = c.env.ADMIN_PASSWORD;
  if (!adminPassword) {
    return c.json({ error: "Admin password not configured" }, 500);
  }

  const body = (await c.req.json().catch(() => ({}))) as { password?: string };
  const provided = typeof body.password === "string" ? body.password : "";
  if (!provided || !(await timingSafeEqualStrings(provided, adminPassword))) {
    return c.json({ error: "Invalid credentials" }, 401);
  }

  const token = await createSessionToken(adminPassword);
  c.header("Set-Cookie", buildSessionCookieHeader(token, isSecureRequest(c.req.raw)));
  return c.json({ authenticated: true });
});

adminRouter.post("/logout", (c) => {
  c.header("Set-Cookie", buildClearSessionCookieHeader(isSecureRequest(c.req.raw)));
  return c.json({ authenticated: false });
});

adminRouter.use("/prompt", requireAdmin);
adminRouter.use("/videos", requireAdmin);
adminRouter.use("/reprocess", requireAdmin);
adminRouter.use("/cron/*", requireAdmin);

adminRouter.get("/prompt", async (c) => {
  try {
    const prompt =
      (await getConfig(c.env.DB, "default_video_prompt")) || DEFAULT_VIDEO_PROMPT;
    return c.json({ prompt });
  } catch (error) {
    console.error(
      JSON.stringify({
        message: "failed to fetch prompt",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return c.json({ error: "Failed to fetch prompt" }, 500);
  }
});

adminRouter.put("/prompt", async (c) => {
  try {
    const body = (await c.req.json()) as { prompt?: string };
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    if (!prompt) {
      return c.json({ error: "Invalid prompt provided" }, 400);
    }
    await setConfig(c.env.DB, "default_video_prompt", prompt);
    return c.json({ message: "Prompt updated successfully", prompt });
  } catch (error) {
    console.error(
      JSON.stringify({
        message: "failed to update prompt",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return c.json({ error: "Failed to update prompt" }, 500);
  }
});

adminRouter.get("/videos", async (c) => {
  try {
    const limit = Number.parseInt(c.req.query("limit") || "100", 10);
    const offset = Number.parseInt(c.req.query("offset") || "0", 10);
    const query = c.req.query("q") || undefined;
    const status = c.req.query("status") || "all";

    const [{ videos, total }, counts] = await Promise.all([
      listVideos(c.env.DB, {
        limit: Number.isNaN(limit) ? 100 : limit,
        offset: Number.isNaN(offset) ? 0 : offset,
        status,
        query,
        includePdfs: true,
      }),
      getVideoCounts(c.env.DB),
    ]);
    return c.json({ videos, total, counts });
  } catch (error) {
    console.error(
      JSON.stringify({
        message: "failed to fetch admin videos",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return c.json({ error: "Failed to fetch videos" }, 500);
  }
});

adminRouter.post("/reprocess", async (c) => {
  try {
    const body = (await c.req.json()) as { videoIds?: string[]; prompt?: string };
    const videoIds = Array.isArray(body.videoIds) ? body.videoIds : [];
    if (videoIds.length === 0) {
      return c.json({ error: "Invalid video IDs provided" }, 400);
    }

    const prompt =
      body.prompt?.trim() ||
      (await getConfig(c.env.DB, "default_video_prompt")) ||
      DEFAULT_VIDEO_PROMPT;

    const reprocessedIds: string[] = [];
    let execCtx: ExecutionContext | undefined;
    try {
      execCtx = c.executionCtx;
    } catch {
      execCtx = undefined;
    }

    for (const videoId of videoIds.slice(0, 20)) {
      const original = await getVideo(c.env.DB, videoId);
      if (!original) continue;

      const parentId = original.parentId || original.id;
      const versions = await getVideoVersions(c.env.DB, parentId);
      const maxVersion = versions.reduce((acc, v) => Math.max(acc, v.version ?? 1), 1);
      const newVersion = maxVersion + 1;
      const newVideoId = generateId();

      const pipelinePromise = runVideoPipeline(c.env, {
        videoId: newVideoId,
        url: original.url,
        prompt,
        parentId,
        version: newVersion,
      });

      if (execCtx && typeof execCtx.waitUntil === "function") {
        execCtx.waitUntil(pipelinePromise);
      }
      reprocessedIds.push(newVideoId);
    }

    return c.json({
      message: `Started reprocessing ${reprocessedIds.length} videos`,
      reprocessedIds,
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        message: "failed to reprocess videos",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return c.json({ error: "Failed to reprocess videos" }, 500);
  }
});

adminRouter.get("/cron/runs", async (c) => {
  try {
    const runs = await getRecentCronRuns(c.env.DB, 20);
    return c.json({ runs });
  } catch (error) {
    return c.json({ error: "Failed to fetch cron runs" }, 500);
  }
});

adminRouter.post("/cron/run", async (c) => {
  try {
    const body = (await c.req.json().catch(() => ({}))) as {
      job?: "poll" | "cleanup" | "hackernews";
      dryRun?: boolean;
    };
    const job = body.job ?? "poll";
    const dryRun = Boolean(body.dryRun);

    if (job === "poll") {
      const report = await runPollPendingJob(c.env, dryRun);
      return c.json(report);
    }
    if (job === "cleanup") {
      const report = await runCleanupJob(c.env, dryRun);
      return c.json(report);
    }
    if (job === "hackernews") {
      const report = await runHackerNewsJob(c.env, dryRun);
      return c.json(report);
    }
    return c.json({ error: "Unknown job type" }, 400);
  } catch (error) {
    return c.json(
      {
        error: "Failed to run cron job",
        details: error instanceof Error ? error.message : String(error),
      },
      500,
    );
  }
});

export default adminRouter;
