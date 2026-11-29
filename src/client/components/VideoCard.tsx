import { forwardRef, useEffect, useRef, useState } from "react";
import type { VideoData } from "../../shared/types.ts";
import { formatDate, truncateText } from "../../shared/utils.ts";

interface VideoCardProps {
  video: VideoData;
  index: number;
  isActive: boolean;
  isMuted: boolean;
  onToggleMute: () => void;
  onOpenStory: (video: VideoData) => void;
  onRemix: (video: VideoData) => void;
  onAnnounce: (msg: string) => void;
}

export const VideoCard = forwardRef<HTMLElement, VideoCardProps>(function VideoCard(
  { video, index, isActive, isMuted, onToggleMute, onOpenStory, onRemix, onAnnounce },
  ref,
) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [mediaError, setMediaError] = useState(false);

  useEffect(() => {
    setMediaError(false);
  }, [video.id]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || video.status !== "completed" || !video.videoUrl) return;

    if (isActive) {
      el.muted = isMuted;
      el.play()
        .then(() => {
          setIsPlaying(true);
        })
        .catch(() => {
          // Browser autoplay policy blocked unmuted playback — retry muted
          el.muted = true;
          el.play()
            .then(() => setIsPlaying(true))
            .catch(() => setIsPlaying(false));
        });
    } else {
      el.pause();
      setIsPlaying(false);
    }
  }, [isActive, video.status, video.videoUrl]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.muted = isMuted;
    }
  }, [isMuted]);

  const togglePlay = () => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      el.play()
        .then(() => {
          setIsPlaying(true);
          onAnnounce(`Playing ${video.title}`);
        })
        .catch(() => setIsPlaying(false));
    } else {
      el.pause();
      setIsPlaying(false);
      onAnnounce(`Paused ${video.title}`);
    }
  };

  let hostname = video.url;
  try {
    hostname = new URL(video.url).hostname.replace(/^www\./, "");
  } catch {
    hostname = video.url;
  }

  return (
    <article
      ref={ref}
      data-index={index}
      className="video-card"
      aria-label={video.title}
    >
      <div className="video-stage">
        {video.status === "processing" ? (
          <div className="video-status-panel">
            <div className="loading-spinner" aria-hidden="true" />
            <h2 style={{ marginTop: "1rem", marginBottom: "0.4rem" }}>
              Generating Video…
            </h2>
            <p style={{ color: "#d4d4e0", maxWidth: "36ch" }}>
              {truncateText(video.title, 90)}
            </p>
            {video.screenshotUrl && (
              <img src={video.screenshotUrl} alt={`Preview of ${video.title}`} />
            )}
          </div>
        ) : video.status === "failed" ? (
          <div className="video-status-panel">
            <span style={{ fontSize: "2.5rem" }} aria-hidden="true">
              ⚠️
            </span>
            <h2 style={{ marginTop: "0.5rem", marginBottom: "0.4rem" }}>
              Generation Failed
            </h2>
            <p style={{ color: "#fecaca", maxWidth: "38ch" }}>
              {video.error || "Video generation did not complete."}
            </p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onRemix(video)}
            >
              Retry / Remix
            </button>
          </div>
        ) : video.videoUrl && !mediaError ? (
          <>
            <video
              ref={videoRef}
              className="video-player"
              src={video.videoUrl}
              poster={video.screenshotUrl}
              loop
              playsInline
              muted={isMuted}
              preload={isActive ? "auto" : "metadata"}
              onClick={togglePlay}
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              onError={() => {
                setMediaError(true);
                setIsPlaying(false);
              }}
            >
              Your browser does not support video playback.
            </video>
            {!isPlaying && (
              <div className="play-indicator" aria-hidden="true">
                <div className="play-indicator-badge">
                  <svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M8 5v14l11-7z" />
                  </svg>
                </div>
              </div>
            )}
          </>
        ) : (
          <div className="video-status-panel">
            <img
              src={video.screenshotUrl}
              alt={`Screenshot of ${video.title}`}
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).style.display = "none";
              }}
            />
            <p style={{ marginTop: "1rem", color: "#d4d4e0", maxWidth: "38ch" }}>
              Video binary not yet backfilled into R2. View the story overview or remix to regenerate.
            </p>
            <div style={{ display: "flex", gap: "0.5rem", marginTop: "0.5rem" }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => onOpenStory(video)}
              >
                Read Story Overview
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => onRemix(video)}
              >
                Remix
              </button>
            </div>
          </div>
        )}

        {/* Bottom Caption Overlay */}
        <div className="video-overlay">
          <div className="video-meta-badges">
            <span className="meta-pill">{hostname}</span>
            {(video.version ?? 1) > 1 && (
              <span className="meta-pill meta-pill-remix">Remix v{video.version}</span>
            )}
            <span className="meta-pill">{formatDate(video.createdAt)}</span>
          </div>

          <h2 className="video-title">{truncateText(video.title, 120)}</h2>
          <p className="video-summary">{truncateText(video.summary, 180)}</p>

          <div className="video-links-row">
            <a href={video.url} target="_blank" rel="noopener noreferrer">
              Original Source ↗
            </a>
            <button type="button" onClick={() => onOpenStory(video)}>
              Story Overview &amp; Lineage
            </button>
          </div>
        </div>

        {/* Right Action Rail */}
        <div className="video-controls" role="group" aria-label="Video controls">
          {video.status === "completed" && video.videoUrl && !mediaError && (
            <>
              <button
                type="button"
                className="control-button"
                data-video-toggle="play"
                aria-label={isPlaying ? "Pause video" : "Play video"}
                aria-pressed={isPlaying}
                onClick={togglePlay}
                title={isPlaying ? "Pause (Space)" : "Play (Space)"}
              >
                {isPlaying ? (
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M6 4h4v16H6V4zm8 0h4v16h-4V4z" />
                  </svg>
                ) : (
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M8 5v14l11-7z" />
                  </svg>
                )}
              </button>

              <button
                type="button"
                className="control-button"
                aria-label={isMuted ? "Unmute audio" : "Mute audio"}
                aria-pressed={!isMuted}
                onClick={onToggleMute}
                title={isMuted ? "Unmute (M)" : "Mute (M)"}
              >
                {isMuted ? (
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
                    <path strokeLinecap="round" strokeLinejoin="round" d="M17 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2" />
                  </svg>
                ) : (
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
                  </svg>
                )}
              </button>
            </>
          )}

          <button
            type="button"
            className="control-button"
            aria-label="Open story overview"
            onClick={() => onOpenStory(video)}
            title="Story Overview"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </button>

          <button
            type="button"
            className="control-button"
            aria-label="Remix this video"
            onClick={() => onRemix(video)}
            title="Remix / Fork Prompt"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
          </button>
        </div>
      </div>
    </article>
  );
});
