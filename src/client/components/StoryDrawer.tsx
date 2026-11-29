import { useEffect, useRef, useState } from "react";
import type { VideoData, VideoDetailResponse } from "../../shared/types.ts";
import { formatDate } from "../../shared/utils.ts";

interface StoryDrawerProps {
  video: VideoData | null;
  onClose: () => void;
  onSelectVersion: (video: VideoData) => void;
  onRemix: (video: VideoData) => void;
}

export function StoryDrawer({
  video,
  onClose,
  onSelectVersion,
  onRemix,
}: StoryDrawerProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [versions, setVersions] = useState<VideoData[]>([]);
  const [loadingVersions, setLoadingVersions] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (video) {
      if (!dialog.open) {
        dialog.showModal();
      }
      setLoadingVersions(true);
      fetch(`/api/videos/${encodeURIComponent(video.id)}`)
        .then((r) => (r.ok ? (r.json() as Promise<VideoDetailResponse>) : null))
        .then((data) => {
          setVersions(data?.versions ?? [video]);
        })
        .catch(() => setVersions([video]))
        .finally(() => setLoadingVersions(false));
    } else if (dialog.open) {
      dialog.close();
    }
  }, [video]);

  // Light-dismiss fallback for browsers without <dialog closedby="any">
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const handleClick = (event: MouseEvent) => {
      if ("closedBy" in HTMLDialogElement.prototype) return;
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const inside =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width;
      if (!inside) {
        dialog.close();
      }
    };
    dialog.addEventListener("click", handleClick);
    return () => dialog.removeEventListener("click", handleClick);
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="app-dialog story-drawer"
      closedby="any"
      aria-labelledby="story-drawer-title"
      onClose={onClose}
    >
      {video && (
        <div className="dialog-inner">
          <div className="dialog-header">
            <h2 id="story-drawer-title">Story Overview</h2>
            <button type="button" className="btn" onClick={onClose} aria-label="Close story overview">
              Close
            </button>
          </div>

          <div className="dialog-body">
            <h3 style={{ marginTop: 0, marginBottom: "0.5rem" }}>{video.title}</h3>

            <p style={{ marginTop: 0, fontSize: "0.85rem", color: "var(--text-muted)" }}>
              Created {formatDate(video.createdAt)} · Version {video.version ?? 1} · Status:{" "}
              <strong>{video.status}</strong>
            </p>

            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", marginBottom: "1rem" }}>
              <a
                href={video.url}
                target="_blank"
                rel="noopener noreferrer"
                className="btn"
              >
                Open Source URL ↗
              </a>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  onClose();
                  onRemix(video);
                }}
              >
                Remix Prompt
              </button>
            </div>

            {video.screenshotUrl && (
              <figure style={{ margin: "0 0 1rem" }}>
                <img
                  src={video.screenshotUrl}
                  alt={`Screenshot for ${video.title}`}
                  style={{
                    width: "100%",
                    borderRadius: "var(--radius-sm)",
                    border: "1px solid var(--border)",
                    maxHeight: "220px",
                    objectFit: "cover",
                  }}
                />
                <figcaption className="field-hint" style={{ marginTop: "0.35rem" }}>
                  Captured webpage reference screenshot
                </figcaption>
              </figure>
            )}

            <section aria-labelledby="summary-heading" style={{ marginBottom: "1.25rem" }}>
              <h4 id="summary-heading" style={{ marginBottom: "0.4rem" }}>
                AI Summary Script
              </h4>
              <div
                style={{
                  whiteSpace: "pre-wrap",
                  fontSize: "0.9rem",
                  background: "var(--surface-elevated)",
                  padding: "0.85rem",
                  borderRadius: "var(--radius-sm)",
                  border: "1px solid var(--border)",
                }}
              >
                {video.summary}
              </div>
            </section>

            {video.prompt && (
              <section aria-labelledby="prompt-heading" style={{ marginBottom: "1.25rem" }}>
                <h4 id="prompt-heading" style={{ marginBottom: "0.4rem" }}>
                  Veo Generation Prompt
                </h4>
                <div
                  style={{
                    whiteSpace: "pre-wrap",
                    fontSize: "0.85rem",
                    color: "var(--text-muted)",
                    background: "var(--surface-elevated)",
                    padding: "0.85rem",
                    borderRadius: "var(--radius-sm)",
                    border: "1px solid var(--border)",
                  }}
                >
                  {video.prompt}
                </div>
              </section>
            )}

            <section aria-labelledby="lineage-heading">
              <h4 id="lineage-heading" style={{ marginBottom: "0.4rem" }}>
                Remix Lineage ({versions.length})
              </h4>
              {loadingVersions ? (
                <p className="field-hint">Loading version history…</p>
              ) : (
                <ul className="lineage-list">
                  {versions.map((v) => (
                    <li key={v.id} className="lineage-item">
                      <div>
                        <strong>v{v.version ?? 1}</strong> · {v.status} · {formatDate(v.createdAt)}
                        {v.id === video.id && " (current)"}
                      </div>
                      {v.id !== video.id && (
                        <button
                          type="button"
                          className="btn"
                          onClick={() => onSelectVersion(v)}
                        >
                          Inspect
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      )}
    </dialog>
  );
}
