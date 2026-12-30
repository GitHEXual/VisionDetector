import type { ReactNode } from "react";

const TIMELINE_OPEN_PREFIX = "turnpike.timelineOpen.";

export function readTimelineOpen(page: "cameras" | "archive") {
  try {
    return localStorage.getItem(`${TIMELINE_OPEN_PREFIX}${page}`) !== "0";
  } catch {
    return true;
  }
}

export function writeTimelineOpen(page: "cameras" | "archive", open: boolean) {
  try {
    localStorage.setItem(`${TIMELINE_OPEN_PREFIX}${page}`, open ? "1" : "0");
  } catch {
    /* ignore quota / private mode */
  }
}

type TimelineDockProps = {
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
};

export function TimelineDock({ open, onToggle, children }: TimelineDockProps) {
  return (
    <div className={`dashTimelineDock${open ? " is-open" : ""}`}>
      <button
        type="button"
        className="dashTimelineToggle"
        aria-expanded={open}
        onClick={onToggle}
      >
        <svg viewBox="0 0 24 24" aria-hidden>
          {open ? (
            <path
              d="M6 9.5 12 15l6-5.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="square"
            />
          ) : (
            <path
              d="M6 14.5 12 9l6 5.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="square"
            />
          )}
        </svg>
        <span>{open ? "Скрыть таймлайн" : "Открыть таймлайн"}</span>
      </button>
      <div className="dashTimelineSheet" aria-hidden={!open} inert={!open ? true : undefined}>
        <div className="dashTimelineSheetInner">{children}</div>
      </div>
    </div>
  );
}
