import { Hono } from "hono";
import adminRouter from "./routes/admin.ts";
import videosRouter from "./routes/videos.ts";
import { handleScheduledEvent } from "./services/cron.ts";
import { getSummaryModel, getVeoModel } from "./services/video-pipeline.ts";

export function createApp() {
  const app = new Hono<{ Bindings: Env }>();

  app.get("/health", async (c) => {
    let dbOk = false;
    try {
      const row = await c.env.DB.prepare("SELECT 1 AS ok").first<{ ok: number }>();
      dbOk = row?.ok === 1;
    } catch {
      dbOk = false;
    }

    return c.json(
      {
        ok: dbOk,
        service: "veo-feed",
        db: dbOk,
        r2: Boolean(c.env.MEDIA_BUCKET),
        models: {
          summary: getSummaryModel(c.env),
          video: getVeoModel(c.env),
          veo: getVeoModel(c.env),
        },
        timestamp: new Date().toISOString(),
      },
      dbOk ? 200 : 503,
    );
  });

  app.route("/api/videos", videosRouter);
  app.route("/api/admin", adminRouter);

  app.onError((err, c) => {
    console.error(
      JSON.stringify({
        message: "unhandled worker error",
        path: new URL(c.req.url).pathname,
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    return c.json({ error: "Internal server error" }, 500);
  });

  app.all("*", async (c) => {
    const env = c.env as Partial<Env> | undefined;
    if (env?.ASSETS) {
      return env.ASSETS.fetch(c.req.raw);
    }
    return c.json({ error: "Not found" }, 404);
  });

  return app;
}

const app = createApp();

export default {
  fetch: app.fetch,
  scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(handleScheduledEvent(controller, env));
  },
} satisfies ExportedHandler<Env>;
