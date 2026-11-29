import type { CronRun, VideoCounts, VideoData, VideoStatus } from "../../shared/types.ts";

export interface VideoRow {
  id: string;
  url: string;
  title: string;
  summary: string;
  screenshot_url: string;
  video_url: string | null;
  status: VideoStatus;
  prompt: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
  veo_operation_id: string | null;
  parent_id: string | null;
  version: number | null;
}

export function mapRowToVideo(row: VideoRow): VideoData {
  return {
    id: row.id,
    url: row.url,
    title: row.title,
    summary: row.summary,
    screenshotUrl: row.screenshot_url,
    videoUrl: row.video_url,
    status: row.status,
    prompt: row.prompt,
    error: row.error,
    veoOperationId: row.veo_operation_id,
    parentId: row.parent_id,
    version: row.version ?? 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function createVideo(
  db: D1Database,
  video: Omit<VideoData, "createdAt" | "updatedAt">,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO tiktok_videos_1
        (id, url, title, summary, screenshot_url, video_url, status, prompt, error, veo_operation_id, parent_id, version)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      video.id,
      video.url,
      video.title,
      video.summary,
      video.screenshotUrl,
      video.videoUrl ?? null,
      video.status,
      video.prompt ?? null,
      video.error ?? null,
      video.veoOperationId ?? null,
      video.parentId ?? null,
      video.version ?? 1,
    )
    .run();
}

export async function updateVideo(
  db: D1Database,
  id: string,
  updates: Partial<VideoData>,
): Promise<void> {
  const fields: string[] = [];
  const values: unknown[] = [];

  if (updates.status !== undefined) {
    fields.push("status = ?");
    values.push(updates.status);
  }
  if (updates.videoUrl !== undefined) {
    fields.push("video_url = ?");
    values.push(updates.videoUrl);
  }
  if (updates.error !== undefined) {
    fields.push("error = ?");
    values.push(updates.error);
  }
  if (updates.veoOperationId !== undefined) {
    fields.push("veo_operation_id = ?");
    values.push(updates.veoOperationId);
  }
  if (updates.summary !== undefined) {
    fields.push("summary = ?");
    values.push(updates.summary);
  }
  if (updates.title !== undefined) {
    fields.push("title = ?");
    values.push(updates.title);
  }

  if (fields.length === 0) return;

  fields.push("updated_at = CURRENT_TIMESTAMP");
  values.push(id);

  await db
    .prepare(`UPDATE tiktok_videos_1 SET ${fields.join(", ")} WHERE id = ?`)
    .bind(...values)
    .run();
}

export async function getVideo(db: D1Database, id: string): Promise<VideoData | null> {
  const row = await db
    .prepare("SELECT * FROM tiktok_videos_1 WHERE id = ?")
    .bind(id)
    .first<VideoRow>();
  return row ? mapRowToVideo(row) : null;
}

export async function getVideoByUrl(db: D1Database, url: string): Promise<VideoData | null> {
  const row = await db
    .prepare("SELECT * FROM tiktok_videos_1 WHERE url = ? LIMIT 1")
    .bind(url)
    .first<VideoRow>();
  return row ? mapRowToVideo(row) : null;
}

export interface ListVideosOptions {
  limit?: number;
  offset?: number;
  status?: string;
  query?: string;
  remixesOnly?: boolean;
  includePdfs?: boolean;
}

export async function listVideos(
  db: D1Database,
  opts: ListVideosOptions = {},
): Promise<{ videos: VideoData[]; total: number }> {
  const limit = Math.min(200, Math.max(1, opts.limit ?? 20));
  const offset = Math.max(0, opts.offset ?? 0);

  const conditions: string[] = [];
  const params: unknown[] = [];

  if (!opts.includePdfs) {
    conditions.push("LOWER(v1.url) NOT LIKE '%.pdf'");
  }

  if (opts.status && opts.status !== "all") {
    conditions.push("v1.status = ?");
    params.push(opts.status);
  }

  if (opts.remixesOnly) {
    conditions.push("(v1.parent_id IS NOT NULL OR COALESCE(v1.version, 1) > 1)");
  } else {
    // Default feed shows latest version per lineage
    conditions.push(
      `NOT EXISTS (
        SELECT 1 FROM tiktok_videos_1 v2
        WHERE COALESCE(v2.parent_id, v2.id) = COALESCE(v1.parent_id, v1.id)
          AND COALESCE(v2.version, 1) > COALESCE(v1.version, 1)
      )`,
    );
  }

  const trimmedQuery = opts.query?.trim();
  if (trimmedQuery) {
    const like = `%${trimmedQuery}%`;
    conditions.push("(v1.title LIKE ? OR v1.summary LIKE ? OR v1.url LIKE ?)");
    params.push(like, like, like);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  const countRow = await db
    .prepare(`SELECT COUNT(*) AS cnt FROM tiktok_videos_1 v1 ${whereClause}`)
    .bind(...params)
    .first<{ cnt: number }>();

  const rowsResult = await db
    .prepare(
      `SELECT v1.* FROM tiktok_videos_1 v1 ${whereClause} ORDER BY v1.created_at DESC LIMIT ? OFFSET ?`,
    )
    .bind(...params, limit, offset)
    .all<VideoRow>();

  return {
    videos: (rowsResult.results ?? []).map(mapRowToVideo),
    total: Number(countRow?.cnt ?? 0),
  };
}

export async function getVideoCounts(db: D1Database): Promise<VideoCounts> {
  const row = await db
    .prepare(
      `SELECT
        COUNT(*) AS total,
        COALESCE(SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END), 0) AS completed,
        COALESCE(SUM(CASE WHEN status = 'processing' THEN 1 ELSE 0 END), 0) AS processing,
        COALESCE(SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0) AS failed,
        COALESCE(SUM(CASE WHEN parent_id IS NOT NULL OR COALESCE(version, 1) > 1 THEN 1 ELSE 0 END), 0) AS remixes
      FROM tiktok_videos_1`,
    )
    .first<{
      total: number;
      completed: number;
      processing: number;
      failed: number;
      remixes: number;
    }>();

  return {
    total: Number(row?.total ?? 0),
    completed: Number(row?.completed ?? 0),
    processing: Number(row?.processing ?? 0),
    failed: Number(row?.failed ?? 0),
    remixes: Number(row?.remixes ?? 0),
  };
}

export async function deleteVideo(db: D1Database, id: string): Promise<boolean> {
  const result = await db
    .prepare("DELETE FROM tiktok_videos_1 WHERE id = ?")
    .bind(id)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

export async function getProcessingVideos(db: D1Database): Promise<VideoData[]> {
  const result = await db
    .prepare("SELECT * FROM tiktok_videos_1 WHERE status = 'processing' ORDER BY created_at ASC")
    .all<VideoRow>();
  return (result.results ?? []).map(mapRowToVideo);
}

export async function getVideoVersions(db: D1Database, idOrParentId: string): Promise<VideoData[]> {
  const result = await db
    .prepare(
      `SELECT * FROM tiktok_videos_1
       WHERE id = ? OR parent_id = ?
       ORDER BY COALESCE(version, 1) DESC, created_at DESC`,
    )
    .bind(idOrParentId, idOrParentId)
    .all<VideoRow>();
  return (result.results ?? []).map(mapRowToVideo);
}

export async function deleteStaleVideos(db: D1Database, hours: number): Promise<number> {
  const result = await db
    .prepare(
      `DELETE FROM tiktok_videos_1
       WHERE status = 'processing'
         AND created_at < datetime('now', '-' || ? || ' hours')`,
    )
    .bind(hours)
    .run();
  return result.meta?.changes ?? 0;
}

export async function getConfig(db: D1Database, key: string): Promise<string | null> {
  const row = await db
    .prepare("SELECT value FROM app_config WHERE key = ?")
    .bind(key)
    .first<{ value: string }>();
  return row?.value ?? null;
}

export async function setConfig(db: D1Database, key: string, value: string): Promise<void> {
  await db
    .prepare(
      `INSERT INTO app_config (key, value, updated_at)
       VALUES (?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
    )
    .bind(key, value)
    .run();
}

export async function startCronRun(
  db: D1Database,
  id: string,
  jobType: string,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO cron_runs (id, job_type, status, processed_count, skipped_count, error_count)
       VALUES (?, ?, 'running', 0, 0, 0)`,
    )
    .bind(id, jobType)
    .run();
}

export async function finishCronRun(
  db: D1Database,
  id: string,
  stats: {
    status: "completed" | "failed" | "skipped";
    processedCount: number;
    skippedCount: number;
    errorCount: number;
    details?: string;
  },
): Promise<void> {
  await db
    .prepare(
      `UPDATE cron_runs
       SET status = ?,
           processed_count = ?,
           skipped_count = ?,
           error_count = ?,
           details = ?,
           finished_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
    )
    .bind(
      stats.status,
      stats.processedCount,
      stats.skippedCount,
      stats.errorCount,
      stats.details ?? null,
      id,
    )
    .run();
}

export async function hasRecentRunningCron(
  db: D1Database,
  jobType: string,
  withinMinutes = 5,
): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT id FROM cron_runs
       WHERE job_type = ?
         AND status = 'running'
         AND started_at >= datetime('now', '-' || ? || ' minutes')
       LIMIT 1`,
    )
    .bind(jobType, withinMinutes)
    .first<{ id: string }>();
  return Boolean(row);
}

export async function getRecentCronRuns(db: D1Database, limit = 20): Promise<CronRun[]> {
  const result = await db
    .prepare("SELECT * FROM cron_runs ORDER BY started_at DESC LIMIT ?")
    .bind(limit)
    .all<{
      id: string;
      job_type: string;
      status: string;
      processed_count: number;
      skipped_count: number;
      error_count: number;
      details: string | null;
      started_at: string;
      finished_at: string | null;
    }>();

  return (result.results ?? []).map((row) => ({
    id: row.id,
    jobType: row.job_type,
    status: row.status,
    processedCount: row.processed_count,
    skippedCount: row.skipped_count,
    errorCount: row.error_count,
    details: row.details,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  }));
}
