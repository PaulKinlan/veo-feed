import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import type { VideoCounts, VideoData, VideosListResponse } from "../shared/types.ts";
import { AdminStudio } from "./components/AdminStudio.tsx";
import { type FeedFilter, FeedToolbar } from "./components/FeedToolbar.tsx";
import { GenerateDialog } from "./components/GenerateDialog.tsx";
import { StoryDrawer } from "./components/StoryDrawer.tsx";
import { VideoCard } from "./components/VideoCard.tsx";

const PAGE_SIZE = 20;

export default function App() {
  const [currentPath, setCurrentPath] = useState<string>(() => window.location.pathname);
  const [videos, setVideos] = useState<VideoData[]>([]);
  const [counts, setCounts] = useState<VideoCounts | null>(null);
  const [totalMatching, setTotalMatching] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [hasMore, setHasMore] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [filter, setFilter] = useState<FeedFilter>("completed");
  const [searchInput, setSearchInput] = useState<string>("");
  const [activeSearch, setActiveSearch] = useState<string>("");

  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [isMuted, setIsMuted] = useState<boolean>(true);
  const [storyVideo, setStoryVideo] = useState<VideoData | null>(null);
  const [generateOpen, setGenerateOpen] = useState<boolean>(false);
  const [remixTarget, setRemixTarget] = useState<VideoData | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [announcement, setAnnouncement] = useState<string>("");

  const feedRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<Array<HTMLElement | null>>([]);
  const sentinelRef = useRef<HTMLDivElement>(null);

  const announce = useCallback((msg: string) => {
    setAnnouncement("");
    requestAnimationFrame(() => setAnnouncement(msg));
  }, []);

  const navigate = useCallback((path: string) => {
    if (window.location.pathname !== path) {
      window.history.pushState({}, "", path);
    }
    setCurrentPath(path);
    if (path === "/admin") {
      document.title = "Admin Studio | Flickity";
    } else if (path === "/processing") {
      document.title = "Processing Queue | Flickity";
    } else {
      document.title = "Flickity — AI Video Feed";
    }
  }, []);

  useEffect(() => {
    const onPopState = () => setCurrentPath(window.location.pathname);
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    fetch("/api/admin/session")
      .then((r) => (r.ok ? (r.json() as Promise<{ authenticated: boolean }>) : { authenticated: false }))
      .then((data) => setIsAuthenticated(Boolean(data.authenticated)))
      .catch(() => setIsAuthenticated(false));
  }, []);

  const effectiveStatus =
    currentPath === "/processing"
      ? "processing"
      : filter === "remixes"
        ? "completed"
        : filter;

  const loadFeed = useCallback(
    async (reset: boolean, offsetOverride = 0) => {
      try {
        if (reset) {
          setLoading(true);
          setActiveIndex(0);
          if (feedRef.current) feedRef.current.scrollTop = 0;
        } else {
          setLoadingMore(true);
        }

        const params = new URLSearchParams({
          limit: String(PAGE_SIZE),
          offset: String(offsetOverride),
          status: effectiveStatus,
        });
        if (filter === "remixes" && currentPath === "/") {
          params.set("remixes", "1");
        }
        if (activeSearch && currentPath === "/") {
          params.set("q", activeSearch);
        }

        const res = await fetch(`/api/videos?${params.toString()}`);
        if (!res.ok) throw new Error("Failed to load videos");
        const data = (await res.json()) as VideosListResponse;

        setCounts(data.counts);
        setTotalMatching(data.total);
        setError(null);

        if (reset) {
          setVideos(data.videos);
          setHasMore(data.videos.length < data.total);
        } else {
          setVideos((prev) => {
            const seen = new Set(prev.map((v) => v.id));
            const merged = [...prev, ...data.videos.filter((v) => !seen.has(v.id))];
            setHasMore(merged.length < data.total);
            return merged;
          });
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load feed");
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [activeSearch, currentPath, effectiveStatus, filter],
  );

  useEffect(() => {
    if (currentPath === "/" || currentPath === "/processing") {
      void loadFeed(true, 0);
    }
  }, [currentPath, filter, activeSearch, loadFeed]);

  // Auto-refresh processing queue every 15s
  useEffect(() => {
    if (currentPath !== "/processing") return;
    const id = window.setInterval(() => {
      void loadFeed(true, 0);
    }, 15000);
    return () => window.clearInterval(id);
  }, [currentPath, loadFeed]);

  // Track active video card via IntersectionObserver
  useEffect(() => {
    const root = feedRef.current;
    if (!root || videos.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const idxStr = entry.target.getAttribute("data-index");
            if (idxStr !== null) {
              const idx = Number.parseInt(idxStr, 10);
              if (!Number.isNaN(idx)) {
                setActiveIndex(idx);
              }
            }
          }
        }
      },
      { root, threshold: 0.55 },
    );

    cardRefs.current.slice(0, videos.length).forEach((el) => {
      if (el) observer.observe(el);
    });

    return () => observer.disconnect();
  }, [videos]);

  // Infinite scroll sentinel
  useEffect(() => {
    const root = feedRef.current;
    const sentinel = sentinelRef.current;
    if (!root || !sentinel || !hasMore || loading || loadingMore) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          void loadFeed(false, videos.length);
        }
      },
      { root, rootMargin: "200px", threshold: 0.1 },
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, loading, loadingMore, loadFeed, videos.length]);

  const scrollToCard = useCallback(
    (nextIndex: number) => {
      const bounded = Math.max(0, Math.min(videos.length - 1, nextIndex));
      const targetEl = cardRefs.current[bounded];
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: "smooth", block: "start" });
        setActiveIndex(bounded);
        const item = videos[bounded];
        if (item) announce(`Video ${bounded + 1} of ${videos.length}: ${item.title}`);
      }
    },
    [announce, videos],
  );

  // Global keyboard shortcuts for feed navigation (↑/↓/j/k, Space, M)
  useEffect(() => {
    if (currentPath !== "/" && currentPath !== "/processing") return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (storyVideo || generateOpen) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) {
        return;
      }

      if (e.key === "ArrowDown" || e.key === "j") {
        e.preventDefault();
        scrollToCard(activeIndex + 1);
      } else if (e.key === "ArrowUp" || e.key === "k") {
        e.preventDefault();
        scrollToCard(activeIndex - 1);
      } else if (e.key === "Home") {
        e.preventDefault();
        scrollToCard(0);
      } else if (e.key === "End") {
        e.preventDefault();
        scrollToCard(videos.length - 1);
      } else if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        setIsMuted((prev) => {
          const next = !prev;
          announce(next ? "Audio muted" : "Audio unmuted");
          return next;
        });
      } else if (e.key === " ") {
        if (tag === "button" || tag === "a") return;
        e.preventDefault();
        const activeCard = cardRefs.current[activeIndex];
        const toggleBtn = activeCard?.querySelector<HTMLButtonElement>('[data-video-toggle="play"]');
        toggleBtn?.click();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [activeIndex, announce, currentPath, generateOpen, scrollToCard, storyVideo, videos.length]);

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = searchInput.trim();
    setActiveSearch(trimmed);
    announce(trimmed ? `Searching for ${trimmed}` : "Showing all videos");
  };

  const handleClearSearch = () => {
    setSearchInput("");
    setActiveSearch("");
    announce("Search cleared");
  };

  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link visually-hidden">
        Skip to main content
      </a>

      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      <FeedToolbar
        currentPath={currentPath}
        onNavigate={navigate}
        searchInput={searchInput}
        onSearchInputChange={setSearchInput}
        onSearchSubmit={handleSearchSubmit}
        onClearSearch={handleClearSearch}
        activeSearch={activeSearch}
        filter={filter}
        onFilterChange={(next) => {
          setFilter(next);
          announce(`Filter set to ${next}`);
        }}
        counts={counts}
        onOpenGenerate={() => {
          setRemixTarget(null);
          setGenerateOpen(true);
        }}
      />

      <main id="main-content" tabIndex={-1} className="feed-main">
        {currentPath === "/admin" ? (
          <AdminStudio
            isAuthenticated={isAuthenticated}
            onAuthChange={setIsAuthenticated}
          />
        ) : loading && videos.length === 0 ? (
          <div className="video-status-panel" role="status">
            <div className="loading-spinner" aria-hidden="true" />
            <p style={{ marginTop: "1rem" }}>Loading Flickity feed…</p>
          </div>
        ) : error ? (
          <div className="video-status-panel" role="alert">
            <p>{error}</p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => loadFeed(true, 0)}
            >
              Retry
            </button>
          </div>
        ) : videos.length === 0 ? (
          <div className="video-status-panel">
            <h1>
              {currentPath === "/processing"
                ? "Processing Queue Empty"
                : "No Matching Videos"}
            </h1>
            <p style={{ color: "#c8c8d4", maxWidth: "42ch" }}>
              {activeSearch
                ? `No stories matched "${activeSearch}". Try clearing your search filter.`
                : currentPath === "/processing"
                  ? "No videos are currently generating."
                  : "No videos matched this filter."}
            </p>
            {activeSearch && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleClearSearch}
              >
                Clear Search
              </button>
            )}
          </div>
        ) : (
          <div
            ref={feedRef}
            className="video-feed"
            role="region"
            aria-label="Vertical video feed"
          >
            <h1 className="visually-hidden">
              {currentPath === "/processing"
                ? "Processing Video Queue"
                : "Flickity AI Video Feed"}
            </h1>

            {videos.map((video, idx) => (
              <VideoCard
                key={video.id}
                ref={(el) => {
                  cardRefs.current[idx] = el;
                }}
                video={video}
                index={idx}
                isActive={idx === activeIndex}
                isMuted={isMuted}
                onToggleMute={() => {
                  setIsMuted((prev) => {
                    const next = !prev;
                    announce(next ? "Audio muted" : "Audio unmuted");
                    return next;
                  });
                }}
                onOpenStory={(v) => setStoryVideo(v)}
                onRemix={(v) => {
                  setRemixTarget(v);
                  setGenerateOpen(true);
                }}
                onAnnounce={announce}
              />
            ))}

            <div
              ref={sentinelRef}
              className="video-card"
              style={{ height: "220px" }}
            >
              {hasMore ? (
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "0.75rem" }}>
                  <div className="loading-spinner" aria-hidden="true" />
                  <span>
                    Loading more ({videos.length} of {totalMatching})…
                  </span>
                </div>
              ) : (
                <div style={{ textAlign: "center" }}>
                  <p style={{ color: "#c8c8d4", marginBottom: "0.75rem" }}>
                    End of feed · Showing {videos.length} of {totalMatching}
                  </p>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => scrollToCard(0)}
                  >
                    Back to Top
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      {(currentPath === "/" || currentPath === "/processing") && videos.length > 0 && (
        <div className="keyboard-hint-bar" aria-hidden="true">
          <span>
            <kbd className="kbd">↑</kbd> <kbd className="kbd">↓</kbd> / <kbd className="kbd">j</kbd>{" "}
            <kbd className="kbd">k</kbd> Navigate
          </span>
          <span>
            <kbd className="kbd">Space</kbd> Play/Pause
          </span>
          <span>
            <kbd className="kbd">M</kbd> {isMuted ? "Unmute" : "Mute"}
          </span>
        </div>
      )}

      <StoryDrawer
        video={storyVideo}
        onClose={() => setStoryVideo(null)}
        onSelectVersion={(v) => setStoryVideo(v)}
        onRemix={(v) => {
          setRemixTarget(v);
          setGenerateOpen(true);
        }}
      />

      <GenerateDialog
        isOpen={generateOpen}
        remixTarget={remixTarget}
        isAuthenticated={isAuthenticated}
        onAuthenticated={() => setIsAuthenticated(true)}
        onClose={() => setGenerateOpen(false)}
        onCreated={(msg) => {
          announce(msg);
          void loadFeed(true, 0);
        }}
      />
    </div>
  );
}
