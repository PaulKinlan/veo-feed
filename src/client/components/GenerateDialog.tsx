import { type FormEvent, useEffect, useRef, useState } from "react";
import type { VideoData } from "../../shared/types.ts";
import { DEFAULT_VIDEO_PROMPT, isValidUrl } from "../../shared/utils.ts";

interface GenerateDialogProps {
  isOpen: boolean;
  remixTarget: VideoData | null;
  isAuthenticated: boolean;
  onAuthenticated: () => void;
  onClose: () => void;
  onCreated: (message: string) => void;
}

export function GenerateDialog({
  isOpen,
  remixTarget,
  isAuthenticated,
  onAuthenticated,
  onClose,
  onCreated,
}: GenerateDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [url, setUrl] = useState("");
  const [prompt, setPrompt] = useState(DEFAULT_VIDEO_PROMPT);
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen) {
      setError(null);
      if (remixTarget) {
        setUrl(remixTarget.url);
        setPrompt(remixTarget.prompt?.trim() || DEFAULT_VIDEO_PROMPT);
      } else {
        setUrl("");
        setPrompt(DEFAULT_VIDEO_PROMPT);
      }
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [isOpen, remixTarget]);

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

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error || "Invalid password");
        return;
      }
      setPassword("");
      onAuthenticated();
    } catch {
      setError("Failed to authenticate");
    } finally {
      setSubmitting(false);
    }
  };

  const handleGenerate = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!remixTarget && !isValidUrl(url)) {
      setError("Please enter a valid public http:// or https:// URL");
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = remixTarget
        ? `/api/videos/${encodeURIComponent(remixTarget.id)}/remix`
        : "/api/videos/generate";
      const payload = remixTarget
        ? { prompt: prompt.trim() || undefined }
        : { url: url.trim(), prompt: prompt.trim() || undefined };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
      };
      if (!res.ok) {
        setError(data.error || "Failed to start video generation");
        return;
      }

      onCreated(data.message || "Video generation queued");
      onClose();
    } catch {
      setError("Network error while starting video generation");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="app-dialog"
      closedby="any"
      aria-labelledby="generate-dialog-title"
      onClose={onClose}
    >
      <div className="dialog-inner">
        <div className="dialog-header">
          <h2 id="generate-dialog-title">
            {remixTarget
              ? `Remix Video (v${(remixTarget.version ?? 1) + 1})`
              : "Create Video from URL"}
          </h2>
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="dialog-body">
          {error && (
            <div className="error-banner" role="alert">
              {error}
            </div>
          )}

          {!isAuthenticated ? (
            <form onSubmit={handleLogin}>
              <p style={{ marginTop: 0 }}>
                Sign in with your admin password to generate or remix Veo videos.
              </p>
              <div className="field-group">
                <label htmlFor="modal-admin-password" className="field-label">
                  Admin Password
                </label>
                <input
                  id="modal-admin-password"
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
                disabled={submitting}
              >
                {submitting ? "Signing in…" : "Sign In to Continue"}
              </button>
            </form>
          ) : (
            <form onSubmit={handleGenerate}>
              <div className="field-group">
                <label htmlFor="generate-url-input" className="field-label">
                  Webpage URL
                </label>
                <span id="generate-url-hint" className="field-hint">
                  Public http(s) webpage to summarize, screenshot, and animate via Veo.
                </span>
                <input
                  id="generate-url-input"
                  type="url"
                  className="field-input"
                  aria-describedby="generate-url-hint"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://example.com/article"
                  readOnly={Boolean(remixTarget)}
                  required
                />
              </div>

              <div className="field-group">
                <label htmlFor="generate-prompt-input" className="field-label">
                  Veo Style &amp; Direction Prompt
                </label>
                <textarea
                  id="generate-prompt-input"
                  className="field-textarea"
                  rows={5}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                />
              </div>

              <div style={{ display: "flex", gap: "0.75rem", justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setPrompt(DEFAULT_VIDEO_PROMPT)}
                >
                  Reset Prompt
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={submitting}
                >
                  {submitting
                    ? "Starting…"
                    : remixTarget
                      ? "Start Remix"
                      : "Generate Video"}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </dialog>
  );
}
