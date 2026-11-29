-- Flickity (Veo Feed) D1 Schema

CREATE TABLE IF NOT EXISTS app_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS tiktok_videos_1 (
  id TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  screenshot_url TEXT NOT NULL,
  video_url TEXT,
  status TEXT NOT NULL DEFAULT 'processing',
  prompt TEXT,
  error TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  veo_operation_id TEXT,
  parent_id TEXT,
  version INTEGER DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_tiktok_videos_url ON tiktok_videos_1(url);
CREATE INDEX IF NOT EXISTS idx_tiktok_videos_status_created ON tiktok_videos_1(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tiktok_videos_parent_id ON tiktok_videos_1(parent_id);

-- Observability table for cron runs and pipeline executions
CREATE TABLE IF NOT EXISTS cron_runs (
  id TEXT PRIMARY KEY,
  job_type TEXT NOT NULL,
  status TEXT NOT NULL,
  processed_count INTEGER NOT NULL DEFAULT 0,
  skipped_count INTEGER NOT NULL DEFAULT 0,
  error_count INTEGER NOT NULL DEFAULT 0,
  details TEXT,
  started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  finished_at DATETIME
);

CREATE INDEX IF NOT EXISTS idx_cron_runs_started ON cron_runs(started_at DESC);
