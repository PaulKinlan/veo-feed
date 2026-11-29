import type { FormEvent } from "react";
import type { VideoCounts } from "../../shared/types.ts";

export type FeedFilter = "completed" | "remixes" | "processing" | "all";

interface FeedToolbarProps {
  currentPath: string;
  onNavigate: (path: string) => void;
  searchInput: string;
  onSearchInputChange: (value: string) => void;
  onSearchSubmit: (e: FormEvent) => void;
  onClearSearch: () => void;
  activeSearch: string;
  filter: FeedFilter;
  onFilterChange: (filter: FeedFilter) => void;
  counts: VideoCounts | null;
  onOpenGenerate: () => void;
}

export function FeedToolbar({
  currentPath,
  onNavigate,
  searchInput,
  onSearchInputChange,
  onSearchSubmit,
  onClearSearch,
  activeSearch,
  filter,
  onFilterChange,
  counts,
  onOpenGenerate,
}: FeedToolbarProps) {
  const isFeed = currentPath === "/";

  return (
    <header className="top-header">
      <div className="top-header-inner">
        <div className="brand-row">
          <a
            href="/"
            className="brand-title"
            onClick={(e) => {
              e.preventDefault();
              onNavigate("/");
            }}
          >
            <span aria-hidden="true">🎬</span>
            <span>Flickity</span>
            {counts && (
              <span className="brand-badge" title="Total videos in catalog">
                {counts.total.toLocaleString()}
              </span>
            )}
          </a>

          <nav aria-label="Primary" className="primary-nav">
            <a
              href="/"
              className="nav-link"
              aria-current={currentPath === "/" ? "page" : undefined}
              onClick={(e) => {
                e.preventDefault();
                onNavigate("/");
              }}
            >
              Feed
            </a>
            <a
              href="/processing"
              className="nav-link"
              aria-current={currentPath === "/processing" ? "page" : undefined}
              onClick={(e) => {
                e.preventDefault();
                onNavigate("/processing");
              }}
            >
              Queue{counts && counts.processing > 0 ? ` (${counts.processing})` : ""}
            </a>
            <a
              href="/admin"
              className="nav-link"
              aria-current={currentPath === "/admin" ? "page" : undefined}
              onClick={(e) => {
                e.preventDefault();
                onNavigate("/admin");
              }}
            >
              Admin
            </a>
          </nav>
        </div>

        <div className="toolbar-controls">
          {isFeed && (
            <>
              <form className="search-form" role="search" onSubmit={onSearchSubmit}>
                <label htmlFor="feed-search" className="visually-hidden">
                  Search videos by title, summary, or URL
                </label>
                <input
                  id="feed-search"
                  type="search"
                  className="search-input"
                  value={searchInput}
                  onChange={(e) => onSearchInputChange(e.target.value)}
                  placeholder="Search stories..."
                />
                {activeSearch && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-pill"
                    style={{ padding: "0.2rem 0.5rem", fontSize: "0.75rem" }}
                    onClick={onClearSearch}
                    aria-label="Clear search"
                  >
                    ×
                  </button>
                )}
                <button
                  type="submit"
                  className="btn btn-ghost btn-pill"
                  style={{ padding: "0.25rem 0.6rem", fontSize: "0.78rem" }}
                >
                  Go
                </button>
              </form>

              <div className="filter-group" role="group" aria-label="Filter videos">
                <button
                  type="button"
                  className="filter-chip"
                  aria-pressed={filter === "completed"}
                  onClick={() => onFilterChange("completed")}
                >
                  Completed{counts ? ` (${counts.completed})` : ""}
                </button>
                <button
                  type="button"
                  className="filter-chip"
                  aria-pressed={filter === "remixes"}
                  onClick={() => onFilterChange("remixes")}
                >
                  Remixes{counts ? ` (${counts.remixes})` : ""}
                </button>
                <button
                  type="button"
                  className="filter-chip"
                  aria-pressed={filter === "all"}
                  onClick={() => onFilterChange("all")}
                >
                  All
                </button>
              </div>
            </>
          )}

          <button
            type="button"
            className="btn btn-primary btn-pill"
            onClick={onOpenGenerate}
          >
            <span aria-hidden="true">+</span>
            <span>Create</span>
          </button>
        </div>
      </div>
    </header>
  );
}
