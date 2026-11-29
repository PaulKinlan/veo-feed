import { generateId, validatePublicUrl } from "../../shared/utils.ts";
import {
  deleteStaleVideos,
  finishCronRun,
  getProcessingVideos,
  getVideoByUrl,
  hasRecentRunningCron,
  startCronRun,
} from "../db/queries.ts";
import { checkVeoOperationStatus, runVideoPipeline } from "./video-pipeline.ts";

const HN_TOP_STORIES_URL = "https://hacker-news.firebaseio.com/v0/topstories.json";
const HN_ITEM_URL = "https://hacker-news.firebaseio.com/v0/item";
const TOP_STORIES_LIMIT = 10;

interface HNStory {
  id: number;
  title: string;
  url?: string;
}

export interface CronJobReport {
  jobType: "poll" | "cleanup" | "hackernews";
  status: "completed" | "skipped" | "failed";
  dryRun: boolean;
  processed: string[];
  skipped: string[];
  errors: Array<{ target: string; error: string }>;
}

export async function runPollPendingJob(
  env: Env,
  dryRun = false,
): Promise<CronJobReport> {
  const runId = generateId();
  const report: CronJobReport = {
    jobType: "poll",
    status: "completed",
    dryRun,
    processed: [],
    skipped: [],
    errors: [],
  };

  if (!dryRun) {
    if (await hasRecentRunningCron(env.DB, "poll", 2)) {
      return { ...report, status: "skipped", skipped: ["already running"] };
    }
    await startCronRun(env.DB, runId, "poll");
  }

  try {
    const pending = await getProcessingVideos(env.DB);
    if (dryRun) {
      report.skipped = pending.map((v) => `${v.id} (${v.title})`);
      return report;
    }

    for (const video of pending) {
      try {
        const updated = await checkVeoOperationStatus(env, video);
        if (updated) {
          report.processed.push(video.id);
        } else {
          report.skipped.push(video.id);
        }
      } catch (err) {
        report.errors.push({
          target: video.id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    await finishCronRun(env.DB, runId, {
      status: "completed",
      processedCount: report.processed.length,
      skippedCount: report.skipped.length,
      errorCount: report.errors.length,
      details: JSON.stringify({ processed: report.processed }),
    });
    return report;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    report.status = "failed";
    report.errors.push({ target: "poll", error: message });
    if (!dryRun) {
      await finishCronRun(env.DB, runId, {
        status: "failed",
        processedCount: report.processed.length,
        skippedCount: report.skipped.length,
        errorCount: report.errors.length,
        details: message,
      });
    }
    return report;
  }
}

export async function runCleanupJob(
  env: Env,
  dryRun = false,
): Promise<CronJobReport> {
  const runId = generateId();
  const report: CronJobReport = {
    jobType: "cleanup",
    status: "completed",
    dryRun,
    processed: [],
    skipped: [],
    errors: [],
  };

  if (!dryRun) {
    await startCronRun(env.DB, runId, "cleanup");
  }

  try {
    if (dryRun) {
      const pending = await getProcessingVideos(env.DB);
      report.skipped = pending.map((v) => v.id);
      return report;
    }

    const deletedCount = await deleteStaleVideos(env.DB, 72);
    if (deletedCount > 0) {
      report.processed.push(`deleted:${deletedCount}`);
    }

    await finishCronRun(env.DB, runId, {
      status: "completed",
      processedCount: deletedCount,
      skippedCount: 0,
      errorCount: 0,
      details: `Deleted ${deletedCount} stale processing videos`,
    });
    return report;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    report.status = "failed";
    report.errors.push({ target: "cleanup", error: message });
    if (!dryRun) {
      await finishCronRun(env.DB, runId, {
        status: "failed",
        processedCount: 0,
        skippedCount: 0,
        errorCount: 1,
        details: message,
      });
    }
    return report;
  }
}

export async function runHackerNewsJob(
  env: Env,
  dryRun = false,
): Promise<CronJobReport> {
  const runId = generateId();
  const report: CronJobReport = {
    jobType: "hackernews",
    status: "completed",
    dryRun,
    processed: [],
    skipped: [],
    errors: [],
  };

  if (!dryRun) {
    if (await hasRecentRunningCron(env.DB, "hackernews", 10)) {
      return { ...report, status: "skipped", skipped: ["already running"] };
    }
    await startCronRun(env.DB, runId, "hackernews");
  }

  try {
    const topRes = await fetch(HN_TOP_STORIES_URL);
    if (!topRes.ok) {
      throw new Error(`HN topstories failed: ${topRes.status}`);
    }
    const storyIds = ((await topRes.json()) as number[]).slice(0, TOP_STORIES_LIMIT);

    for (const storyId of storyIds) {
      try {
        const itemRes = await fetch(`${HN_ITEM_URL}/${storyId}.json`);
        if (!itemRes.ok) {
          report.skipped.push(`Story ${storyId} (HTTP ${itemRes.status})`);
          continue;
        }
        const story = (await itemRes.json()) as HNStory | null;
        if (!story?.url) {
          report.skipped.push(`${story?.title ?? storyId} (no URL)`);
          continue;
        }
        if (story.url.toLowerCase().endsWith(".pdf")) {
          report.skipped.push(`${story.title} (PDF)`);
          continue;
        }
        const urlCheck = validatePublicUrl(story.url);
        if (!urlCheck.ok) {
          report.skipped.push(`${story.title} (blocked URL)`);
          continue;
        }
        const existing = await getVideoByUrl(env.DB, urlCheck.url);
        if (existing) {
          report.skipped.push(`${story.title} (duplicate)`);
          continue;
        }

        if (dryRun) {
          report.processed.push(`[dry-run] ${story.title}`);
        } else {
          const videoId = generateId();
          await runVideoPipeline(env, {
            videoId,
            url: urlCheck.url,
            prompt: null,
          });
          report.processed.push(story.title);
        }
      } catch (err) {
        report.errors.push({
          target: `Story ${storyId}`,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    if (!dryRun) {
      await finishCronRun(env.DB, runId, {
        status: "completed",
        processedCount: report.processed.length,
        skippedCount: report.skipped.length,
        errorCount: report.errors.length,
        details: JSON.stringify({
          processed: report.processed,
          skipped: report.skipped.slice(0, 10),
        }),
      });
    }
    return report;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    report.status = "failed";
    report.errors.push({ target: "hackernews", error: message });
    if (!dryRun) {
      await finishCronRun(env.DB, runId, {
        status: "failed",
        processedCount: report.processed.length,
        skippedCount: report.skipped.length,
        errorCount: report.errors.length,
        details: message,
      });
    }
    return report;
  }
}

/**
 * Idempotent scheduled handler routing Cloudflare Cron expressions to jobs.
 * Note: Staging wrangler.jsonc keeps `triggers.crons = []` until cutover.
 */
export async function handleScheduledEvent(
  controller: ScheduledController,
  env: Env,
): Promise<void> {
  const cron = controller.cron;
  console.log(JSON.stringify({ message: "cron triggered", cron }));

  if (cron === "* * * * *") {
    await runPollPendingJob(env, false);
    return;
  }
  if (cron === "0 * * * *") {
    await runCleanupJob(env, false);
    return;
  }
  if (cron === "0 21 */2 * *") {
    await runHackerNewsJob(env, false);
    return;
  }

  // Fallback: run poll + cleanup
  await runPollPendingJob(env, false);
  await runCleanupJob(env, false);
}
