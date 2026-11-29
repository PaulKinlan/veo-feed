#!/usr/bin/env node
/**
 * Resumable local script to backfill historical Veo Feed MP4s and PNG screenshots
 * from an existing origin into Cloudflare R2 (`veo-feed-media`).
 *
 * Usage:
 *   node scripts/backfill-r2.mjs --origin=https://your-old-origin --limit=100
 *   node scripts/backfill-r2.mjs --origin=https://your-old-origin --all
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const args = process.argv.slice(2);
const getArg = (prefix) => {
  const found = args.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : null;
};

const origin = getArg("--origin=");
const limitArg = getArg("--limit=");
const allFlag = args.includes("--all");
const dryRun = args.includes("--dry-run");
const bucket = getArg("--bucket=") || "veo-feed-media";
const dbName = getArg("--db=") || "veo-feed-db";

if (!origin) {
  console.error("Error: --origin=https://... is required.");
  process.exit(1);
}

const statePath = path.join(os.tmpdir(), "veo-feed-backfill-state.json");
const state = fs.existsSync(statePath)
  ? JSON.parse(fs.readFileSync(statePath, "utf8"))
  : { completedIds: [] };
const doneSet = new Set(state.completedIds || []);

function runWrangler(wranglerArgs) {
  return execFileSync("npx", ["--no-install", "wrangler", ...wranglerArgs], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function listCompletedIds() {
  const limit = allFlag ? 5000 : Number.parseInt(limitArg || "50", 10);
  const out = runWrangler([
    "d1",
    "execute",
    dbName,
    "--remote",
    "--json",
    "--command",
    `SELECT id FROM tiktok_videos_1 WHERE status = 'completed' ORDER BY created_at DESC LIMIT ${limit};`,
  ]);
  const parsed = JSON.parse(out);
  const rows = parsed[0]?.results || [];
  return rows.map((r) => r.id);
}

async function downloadAndPut(id, kind) {
  const isVideo = kind === "video";
  const remotePath = isVideo ? `/api/videos/actual/${id}` : `/api/videos/screenshot/${id}`;
  const r2Key = isVideo ? `videos/${id}.mp4` : `screenshots/${id}.png`;
  const contentType = isVideo ? "video/mp4" : "image/png";
  const url = new URL(remotePath, origin).toString();

  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 100) {
    throw new Error(`Unexpected tiny payload (${buf.length} bytes) from ${url}`);
  }

  if (dryRun) {
    console.log(`[dry-run] would upload ${r2Key} (${buf.length} bytes)`);
    return;
  }

  const tmpFile = path.join(os.tmpdir(), `${id}.${isVideo ? "mp4" : "png"}`);
  fs.writeFileSync(tmpFile, buf);
  try {
    runWrangler([
      "r2",
      "object",
      "put",
      `${bucket}/${r2Key}`,
      `--file=${tmpFile}`,
      `--content-type=${contentType}`,
      "--cache-control=public, max-age=31536000, immutable",
      "--remote",
    ]);
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
}

async function main() {
  const ids = listCompletedIds();
  console.log(`Found ${ids.length} completed videos (${doneSet.size} already in local checkpoint).`);

  for (const id of ids) {
    if (doneSet.has(id)) continue;
    try {
      await downloadAndPut(id, "video");
      await downloadAndPut(id, "screenshot");
      doneSet.add(id);
      if (!dryRun) {
        fs.writeFileSync(statePath, JSON.stringify({ completedIds: Array.from(doneSet) }, null, 2));
      }
      console.log(`Migrated ${id}`);
    } catch (err) {
      console.error(`Failed ${id}:`, err instanceof Error ? err.message : String(err));
    }
  }
  console.log("Backfill complete.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
