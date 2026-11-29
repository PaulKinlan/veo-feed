import { type FormEvent, useCallback, useEffect, useState } from "react";
import type { CronRun, VideoCounts, VideoData } from "../../shared/types.ts";
import { formatDate } from "../../shared/utils.ts";

interface AdminStudioProps {
  isAuthenticated: boolean;
  onAuthChange: (authenticated: boolean) => void;
}

export function AdminStudio({ isAuthenticated, onAuthChange }: AdminStudioProps) {
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  const [prompt, setPrompt] = useState("");
  const [savedPrompt, setSavedPrompt] = useState("");
  const [videos, setVideos] = useState<VideoData[]>([]);
  const [counts, setCounts] = useState<VideoCounts | null>(null);
  const [cronRuns, setCronRuns] = useState<CronRun[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [filterQuery, setFilterQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [savingPrompt, setSavingPrompt] = useState(false);
  const [reprocessing, setReprocessing] = useState(false);
  const [cronRunning, setCronRunning] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const loadAdminData = useCallback(async () => {
    setLoading(true);
    try {
      const [promptRes, videosRes, runsRes] = await Promise.all([
        fetch("/api/admin/prompt"),
        fetch(`/api/admin/videos?limit=100&q=${encodeURIComponent(filterQuery)}`),
        fetch("/api/admin/cron/runs"),
      ]);

      if (promptRes.status === 401 || videosRes.status === 401) {
        onAuthChange(false);
        return;
      }

      if (promptRes.ok) {
        const pData = (await promptRes.json()) as { prompt: string };
        setPrompt(pData.prompt);
        setSavedPrompt(pData.prompt);
      }

      if (videosRes.ok) {
        const vData = (await videosRes.json()) as {
          videos: VideoData[];
          counts: VideoCounts;
        };
        setVideos(vData.videos);
        setCounts(vData.counts);
      }

      if (runsRes.ok) {
        const rData = (await runsRes.json()) as { runs: CronRun[] };
        setCronRuns(rData.runs);
      }
    } catch {
      setBanner({ type: "error", text: "Failed to load admin studio data" });
    } finally {
      setLoading(false);
    }
  }, [filterQuery, onAuthChange]);

  useEffect(() => {
    if (isAuthenticated) {
      void loadAdminData();
    }
  }, [isAuthenticated, loadAdminData]);

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthLoading(true);
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setAuthError(data.error || "Invalid credentials");
        return;
      }
      setPassword("");
      onAuthChange(true);
    } catch {
      setAuthError("Failed to sign in");
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    await fetch("/api/admin/logout", { method: "POST" });
    onAuthChange(false);
  };

  const handleSavePrompt = async (e: FormEvent) => {
    e.preventDefault();
    setSavingPrompt(true);
    setBanner(null);
    try {
      const res = await fetch("/api/admin/prompt", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setBanner({ type: "error", text: data.error || "Failed to save prompt" });
        return;
      }
      setSavedPrompt(prompt);
      setBanner({ type: "success", text: "Default prompt updated." });
    } catch {
      setBanner({ type: "error", text: "Network error saving prompt" });
    } finally {
      setSavingPrompt(false);
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleReprocess = async () => {
    if (selectedIds.size === 0) return;
    setReprocessing(true);
    setBanner(null);
    try {
      const res = await fetch("/api/admin/reprocess", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ videoIds: Array.from(selectedIds) }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        message?: string;
        error?: string;
      };
      if (!res.ok) {
        setBanner({ type: "error", text: data.error || "Reprocess failed" });
        return;
      }
      setSelectedIds(new Set());
      setBanner({ type: "success", text: data.message || "Reprocessing started." });
      void loadAdminData();
    } catch {
      setBanner({ type: "error", text: "Network error starting reprocess" });
    } finally {
      setReprocessing(false);
    }
  };

  const handleDelete = async (id: string) => {
    setBanner(null);
    try {
      const res = await fetch(`/api/videos/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        setBanner({ type: "error", text: "Failed to delete video" });
        return;
      }
      setVideos((prev) => prev.filter((v) => v.id !== id));
      setBanner({ type: "success", text: `Deleted video ${id}` });
    } catch {
      setBanner({ type: "error", text: "Failed to delete video" });
    }
  };

  const handleTriggerCron = async (job: "poll" | "cleanup" | "hackernews", dryRun: boolean) => {
    setCronRunning(`${job}-${dryRun ? "dry" : "live"}`);
    setBanner(null);
    try {
      const res = await fetch("/api/admin/cron/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ job, dryRun }),
      });
      const data = (await res.json()) as {
        status?: string;
        processed?: string[];
        skipped?: string[];
        errors?: Array<{ target: string; error: string }>;
        error?: string;
      };
      if (!res.ok) {
        setBanner({ type: "error", text: data.error || "Cron execution failed" });
        return;
      }
      setBanner({
        type: "success",
        text: `${job} (${dryRun ? "dry-run" : "live"}): status=${data.status}, processed=${data.processed?.length ?? 0}, skipped=${data.skipped?.length ?? 0}, errors=${data.errors?.length ?? 0}`,
      });
      void loadAdminData();
    } catch {
      setBanner({ type: "error", text: "Failed to trigger cron job" });
    } finally {
      setCronRunning(null);
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="admin-shell">
        <div className="admin-container" style={{ maxWidth: "460px" }}>
          <section className="admin-card" aria-labelledby="admin-login-heading">
            <h1 id="admin-login-heading" style={{ marginTop: 0 }}>
              Admin Studio Login
            </h1>
            <p style={{ color: "var(--text-muted)" }}>
              Authenticate using your Flickity admin password. Session cookies are HttpOnly and SameSite=Lax.
            </p>
            {authError && (
              <div className="error-banner" role="alert">
                {authError}
              </div>
            )}
            <form onSubmit={handleLogin}>
              <div className="field-group">
                <label htmlFor="admin-password-input" className="field-label">
                  Admin Password
                </label>
                <input
                  id="admin-password-input"
                  type="password"
                  className="field-input"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                />
              </div>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={authLoading}
              >
                {authLoading ? "Verifying…" : "Sign In"}
              </button>
            </form>
          </section>
        </div>
      </div>
    );
  }

  const promptDirty = prompt !== savedPrompt;

  return (
    <div className="admin-shell">
      <div className="admin-container">
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "1rem",
          }}
        >
          <div>
            <h1 style={{ margin: 0 }}>Flickity Admin Studio</h1>
            <p style={{ margin: "0.25rem 0 0", color: "var(--text-muted)" }}>
              Manage default Veo prompts, reprocess catalog items, and run cron diagnostics.
            </p>
          </div>
          <button type="button" className="btn" onClick={handleLogout}>
            Sign Out
          </button>
        </div>

        {banner && (
          <div
            className={banner.type === "success" ? "success-banner" : "error-banner"}
            role={banner.type === "error" ? "alert" : "status"}
          >
            {banner.text}
          </div>
        )}

        {counts && (
          <section aria-label="Catalog statistics" className="stats-grid">
            <div className="stat-tile">
              <div className="stat-value">{counts.total.toLocaleString()}</div>
              <div className="stat-label">Total Videos</div>
            </div>
            <div className="stat-tile">
              <div className="stat-value">{counts.completed.toLocaleString()}</div>
              <div className="stat-label">Completed</div>
            </div>
            <div className="stat-tile">
              <div className="stat-value">{counts.processing.toLocaleString()}</div>
              <div className="stat-label">Processing</div>
            </div>
            <div className="stat-tile">
              <div className="stat-value">{counts.failed.toLocaleString()}</div>
              <div className="stat-label">Failed</div>
            </div>
            <div className="stat-tile">
              <div className="stat-value">{counts.remixes.toLocaleString()}</div>
              <div className="stat-label">Remixes</div>
            </div>
          </section>
        )}

        <section className="admin-card" aria-labelledby="prompt-editor-heading">
          <h2 id="prompt-editor-heading">Default Video Prompt</h2>
          <form onSubmit={handleSavePrompt}>
            <div className="field-group">
              <label htmlFor="default-prompt-textarea" className="field-label">
                Prompt Template
              </label>
              <span id="default-prompt-hint" className="field-hint">
                Used for new Hacker News ingestion runs and default URL generation requests.
              </span>
              <textarea
                id="default-prompt-textarea"
                aria-describedby="default-prompt-hint"
                className="field-textarea"
                rows={6}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                disabled={savingPrompt}
              />
            </div>
            <div style={{ display: "flex", gap: "0.75rem", alignItems: "center" }}>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={!promptDirty || savingPrompt}
              >
                {savingPrompt ? "Saving…" : "Save Prompt"}
              </button>
              <button
                type="button"
                className="btn"
                disabled={!promptDirty || savingPrompt}
                onClick={() => setPrompt(savedPrompt)}
              >
                Reset
              </button>
              {promptDirty && (
                <span className="field-hint" style={{ color: "var(--warning)" }}>
                  Unsaved changes
                </span>
              )}
            </div>
          </form>
        </section>

        <section className="admin-card" aria-labelledby="cron-ops-heading">
          <h2 id="cron-ops-heading">Scheduled Jobs &amp; Dry-Run Triggers</h2>
          <p className="field-hint" style={{ marginTop: 0 }}>
            Staging keeps automatic Cloudflare Cron Triggers disabled while Val Town crons are active. Use Dry Run to test safely.
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", marginBottom: "1rem" }}>
            <button
              type="button"
              className="btn"
              disabled={Boolean(cronRunning)}
              onClick={() => handleTriggerCron("poll", true)}
            >
              Dry Run: Poll Pending
            </button>
            <button
              type="button"
              className="btn"
              disabled={Boolean(cronRunning)}
              onClick={() => handleTriggerCron("cleanup", true)}
            >
              Dry Run: Cleanup
            </button>
            <button
              type="button"
              className="btn"
              disabled={Boolean(cronRunning)}
              onClick={() => handleTriggerCron("hackernews", true)}
            >
              Dry Run: Hacker News
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={Boolean(cronRunning)}
              onClick={() => handleTriggerCron("poll", false)}
            >
              Run Poll Now
            </button>
          </div>

          {cronRuns.length > 0 && (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.85rem" }}>
                <thead>
                  <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border)" }}>
                    <th scope="col" style={{ padding: "0.45rem" }}>Job</th>
                    <th scope="col" style={{ padding: "0.45rem" }}>Status</th>
                    <th scope="col" style={{ padding: "0.45rem" }}>Processed</th>
                    <th scope="col" style={{ padding: "0.45rem" }}>Skipped</th>
                    <th scope="col" style={{ padding: "0.45rem" }}>Errors</th>
                    <th scope="col" style={{ padding: "0.45rem" }}>Started</th>
                  </tr>
                </thead>
                <tbody>
                  {cronRuns.map((run) => (
                    <tr key={run.id} style={{ borderBottom: "1px solid var(--border)" }}>
                      <td style={{ padding: "0.45rem" }}>{run.jobType}</td>
                      <td style={{ padding: "0.45rem" }}>{run.status}</td>
                      <td style={{ padding: "0.45rem" }}>{run.processedCount}</td>
                      <td style={{ padding: "0.45rem" }}>{run.skippedCount}</td>
                      <td style={{ padding: "0.45rem" }}>{run.errorCount}</td>
                      <td style={{ padding: "0.45rem" }}>{formatDate(run.startedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="admin-card" aria-labelledby="reprocess-heading">
          <h2 id="reprocess-heading">Reprocess &amp; Manage Videos</h2>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem", alignItems: "end", marginBottom: "0.75rem" }}>
            <div className="field-group" style={{ marginBottom: 0, flex: "1 1 240px" }}>
              <label htmlFor="admin-video-filter" className="field-label">
                Filter Videos
              </label>
              <input
                id="admin-video-filter"
                type="search"
                className="field-input"
                value={filterQuery}
                onChange={(e) => setFilterQuery(e.target.value)}
                placeholder="Search title, summary, or URL…"
              />
            </div>

            <button
              type="button"
              className="btn"
              onClick={() =>
                setSelectedIds(
                  selectedIds.size === videos.length
                    ? new Set()
                    : new Set(videos.map((v) => v.id)),
                )
              }
            >
              {selectedIds.size === videos.length && videos.length > 0
                ? "Deselect All"
                : "Select All"}
            </button>

            <button
              type="button"
              className="btn btn-primary"
              disabled={selectedIds.size === 0 || reprocessing}
              onClick={handleReprocess}
            >
              {reprocessing
                ? "Reprocessing…"
                : `Reprocess Selected (${selectedIds.size})`}
            </button>
          </div>

          {loading ? (
            <p className="field-hint">Loading catalog…</p>
          ) : (
            <ul className="video-selector-list">
              {videos.map((v) => {
                const checkboxId = `select-video-${v.id}`;
                return (
                  <li key={v.id} className="video-selector-row">
                    <input
                      id={checkboxId}
                      type="checkbox"
                      checked={selectedIds.has(v.id)}
                      onChange={() => toggleSelect(v.id)}
                      style={{ marginTop: "0.25rem" }}
                    />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <label htmlFor={checkboxId} style={{ fontWeight: 600, cursor: "pointer", display: "block" }}>
                        {v.title}
                      </label>
                      <div className="field-hint">
                        {v.status} · v{v.version ?? 1} · {formatDate(v.createdAt)} · {v.url}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-danger"
                      style={{ padding: "0.35rem 0.65rem", fontSize: "0.78rem" }}
                      onClick={() => handleDelete(v.id)}
                      aria-label={`Delete ${v.title}`}
                    >
                      Delete
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
