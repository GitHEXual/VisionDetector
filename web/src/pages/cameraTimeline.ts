export const PLAYBACK_SPEEDS = [0.5, 1, 2, 4] as const;
export type PlaybackSpeed = (typeof PLAYBACK_SPEEDS)[number];

export const ARCHIVE_DAYS = 30;
export const TIMELINE_DAY_SECONDS = 24 * 3600;
export const TIMELINE_SPAN_SECONDS = ARCHIVE_DAYS * TIMELINE_DAY_SECONDS;
export const TIMELINE_ZOOM_MIN = 0.15;
export const TIMELINE_MIN_VIEW_SECONDS = 10;
export const TIMELINE_ZOOM_MAX = TIMELINE_SPAN_SECONDS / TIMELINE_MIN_VIEW_SECONDS;
export const TIMELINE_RANGE_MIN = 60 / TIMELINE_SPAN_SECONDS;
export const TIMELINE_VIEW_PAD = 0.12;
export const TIMELINE_FUTURE_VIEW_MAX = 0.25;

export type TimelineDragMode = "scrub" | "range-start" | "range-end" | "range-move" | "range-create";

export type TimelineDragState = {
  mode: TimelineDragMode;
  originProgress: number;
  originStart: number;
  originEnd: number;
  moved: boolean;
};

export type StripPanState = {
  originX: number;
  originViewStart: number;
};

export type StripMarkKind = "date" | "time";

export type StripMark = {
  key: string;
  progress: number;
  kind: StripMarkKind;
  label: string;
};

export type RulerTickKind = "date" | "major" | "minor";

export type RulerTick = {
  key: string;
  progress: number;
  kind: RulerTickKind;
  label?: string;
  labelKind?: StripMarkKind;
};

const STRIP_STEP_SECONDS = [
  1,
  2,
  5,
  10,
  15,
  30,
  60,
  2 * 60,
  5 * 60,
  10 * 60,
  15 * 60,
  30 * 60,
  60 * 60,
  2 * 3600,
  3 * 3600,
  6 * 3600,
  12 * 3600,
  TIMELINE_DAY_SECONDS,
  2 * TIMELINE_DAY_SECONDS,
  7 * TIMELINE_DAY_SECONDS,
] as const;

const STRIP_TARGET_LABELS = 7;
const TRACK_TARGET_LABELS = 8;
const RULER_MAX_TICKS = 256;

export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function clampViewStart(start: number, span: number, now = nowTimelineProgress()) {
  const pad = Math.max(span * TIMELINE_VIEW_PAD, Math.min(0.04, span * 0.5));
  const minStart = Math.min(0, 1 - span) - pad;
  const archiveMaxStart = Math.max(0, 1 - span) + pad;
  const futureMaxStart = now - span * (1 - TIMELINE_FUTURE_VIEW_MAX);
  const maxStart = Math.min(archiveMaxStart, futureMaxStart);
  return clamp(start, Math.min(minStart, maxStart), maxStart);
}

export function clampRangeToLive(start: number, end: number, now = nowTimelineProgress()) {
  const live = clamp(now, 0, 1);
  const minSpan = live > 0 ? Math.min(TIMELINE_RANGE_MIN, live) : 0;
  let nextStart = start;
  let nextEnd = end;
  if (nextEnd < nextStart) {
    const swap = nextStart;
    nextStart = nextEnd;
    nextEnd = swap;
  }
  nextEnd = Math.min(nextEnd, live);
  nextStart = clamp(nextStart, 0, Math.max(0, nextEnd - minSpan));
  if (nextEnd - nextStart < minSpan) {
    nextStart = Math.max(0, nextEnd - minSpan);
    nextEnd = Math.min(live, nextStart + minSpan);
  }
  return { start: nextStart, end: nextEnd };
}

export function fragmentOffscreenSide(
  rangeStart: number,
  rangeEnd: number,
  viewStart: number,
  viewSpan: number,
): "left" | "right" | null {
  if (viewSpan <= 0) return null;
  const start = (rangeStart - viewStart) / viewSpan;
  const end = (rangeEnd - viewStart) / viewSpan;
  if (end < 0) return "left";
  if (start > 1) return "right";
  return null;
}

export function archiveOriginMs() {
  const origin = new Date();
  origin.setHours(0, 0, 0, 0);
  origin.setDate(origin.getDate() - (ARCHIVE_DAYS - 1));
  return origin.getTime();
}

export function progressToDate(progress: number) {
  return new Date(archiveOriginMs() + progress * TIMELINE_SPAN_SECONDS * 1000);
}

export function dateToProgress(date: Date | number) {
  const ms = typeof date === "number" ? date : date.getTime();
  return clamp((ms - archiveOriginMs()) / (TIMELINE_SPAN_SECONDS * 1000), 0, 1);
}

export function nowTimelineProgress() {
  return dateToProgress(Date.now());
}

export function progressForAvailableSegment(
  playhead: number,
  rangeStart: number,
  rangeEnd: number,
  segments: Array<{ started_at: number; ended_at: number }>,
) {
  if (!segments.length) return null;
  const ts = progressToDate(playhead).getTime() / 1000;
  if (segments.some((segment) => ts >= segment.started_at && ts <= segment.ended_at + 0.4)) return null;
  const startTs = progressToDate(rangeStart).getTime() / 1000;
  const endTs = progressToDate(rangeEnd).getTime() / 1000;
  const inRange = [...segments]
    .filter((segment) => segment.ended_at >= startTs && segment.started_at <= endTs)
    .sort((a, b) => a.started_at - b.started_at);
  if (!inRange.length) return null;
  const next = inRange.find((segment) => segment.ended_at >= ts) ?? inRange[inRange.length - 1];
  const targetTs = ts < next.started_at ? next.started_at : Math.max(next.started_at, Math.min(next.ended_at - 0.2, ts));
  return clamp(dateToProgress(targetTs * 1000), rangeStart, rangeEnd);
}

export function hoursAgoTimelineProgress(hours: number) {
  return dateToProgress(Date.now() - hours * 3600 * 1000);
}

export type RecordingRange = { from: number; to: number };

export function formatTimelineClock(progress: number, withSeconds = true) {
  const date = progressToDate(progress);
  const hours = date.getHours().toString().padStart(2, "0");
  const minutes = date.getMinutes().toString().padStart(2, "0");
  if (!withSeconds) return `${hours}:${minutes}`;
  const seconds = date.getSeconds().toString().padStart(2, "0");
  return `${hours}:${minutes}:${seconds}`;
}

export function formatTimelineDate(progress: number) {
  const date = progressToDate(progress);
  const day = date.getDate().toString().padStart(2, "0");
  const month = (date.getMonth() + 1).toString().padStart(2, "0");
  const year = date.getFullYear().toString().slice(-2);
  return `${day}.${month}.${year}`;
}

export function formatTimelineStamp(progress: number, withSeconds = true) {
  return `${formatTimelineDate(progress)} ${formatTimelineClock(progress, withSeconds)}`;
}

function chooseStripStepSeconds(viewSpan: number) {
  const visibleSeconds = Math.max(viewSpan * TIMELINE_SPAN_SECONDS, 8);
  const target = visibleSeconds / STRIP_TARGET_LABELS;
  return STRIP_STEP_SECONDS.find((step) => step >= target) ?? STRIP_STEP_SECONDS[STRIP_STEP_SECONDS.length - 1];
}

function chooseTrackStepSeconds(viewSpan: number) {
  const visibleSeconds = Math.max(viewSpan * TIMELINE_SPAN_SECONDS, 8);
  const target = visibleSeconds / TRACK_TARGET_LABELS;
  return STRIP_STEP_SECONDS.find((step) => step >= target) ?? STRIP_STEP_SECONDS[STRIP_STEP_SECONDS.length - 1];
}

function minorStepSeconds(majorStep: number) {
  if (majorStep >= 7 * TIMELINE_DAY_SECONDS) return TIMELINE_DAY_SECONDS;
  if (majorStep >= 2 * TIMELINE_DAY_SECONDS) return TIMELINE_DAY_SECONDS;
  if (majorStep >= TIMELINE_DAY_SECONDS) return 6 * 3600;
  if (majorStep >= 6 * 3600) return 3600;
  if (majorStep >= 2 * 3600) return 30 * 60;
  if (majorStep >= 3600) return 15 * 60;
  if (majorStep >= 30 * 60) return 10 * 60;
  if (majorStep >= 15 * 60) return 5 * 60;
  if (majorStep >= 5 * 60) return 60;
  if (majorStep >= 60) return 15;
  if (majorStep >= 30) return 10;
  if (majorStep >= 15) return 5;
  if (majorStep >= 5) return 1;
  return 1;
}

function alignStripCursor(date: Date, stepSeconds: number) {
  const cursor = new Date(date);
  if (stepSeconds >= TIMELINE_DAY_SECONDS) {
    cursor.setHours(0, 0, 0, 0);
    const dayStep = Math.round(stepSeconds / TIMELINE_DAY_SECONDS);
    if (dayStep >= 7) {
      const mondayOffset = (cursor.getDay() + 6) % 7;
      cursor.setDate(cursor.getDate() - mondayOffset);
    }
    if (cursor.getTime() < date.getTime()) {
      cursor.setDate(cursor.getDate() + dayStep);
    }
    return cursor;
  }

  if (stepSeconds < 60) {
    const stepMs = Math.max(1, stepSeconds) * 1000;
    const aligned = Math.ceil(date.getTime() / stepMs) * stepMs;
    return new Date(aligned);
  }

  cursor.setSeconds(0, 0);
  if (stepSeconds >= 3600) {
    const hourStep = Math.max(1, Math.round(stepSeconds / 3600));
    const hour = Math.ceil(cursor.getHours() / hourStep) * hourStep;
    cursor.setMinutes(0, 0, 0);
    cursor.setHours(0, 0, 0, 0);
    cursor.setHours(hour);
    if (cursor.getTime() < date.getTime()) cursor.setHours(hour + hourStep);
    return cursor;
  }

  const minuteStep = Math.max(1, Math.round(stepSeconds / 60));
  const minutes = Math.ceil((cursor.getHours() * 60 + cursor.getMinutes()) / minuteStep) * minuteStep;
  cursor.setHours(0, 0, 0, 0);
  cursor.setMinutes(minutes);
  if (cursor.getTime() < date.getTime()) cursor.setMinutes(minutes + minuteStep);
  return cursor;
}

function formatStripTimeLabel(date: Date, stepSeconds: number) {
  const hours = date.getHours().toString().padStart(2, "0");
  const minutes = date.getMinutes().toString().padStart(2, "0");
  if (stepSeconds < 60) {
    const seconds = date.getSeconds().toString().padStart(2, "0");
    return `${hours}:${minutes}:${seconds}`;
  }
  return `${hours}:${minutes}`;
}

export function parseTimelineClock(value: string, fallbackDayProgress?: number) {
  const stamped = value.trim().match(/^(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4}))?\s+(\d{1,2}):([0-5]?\d)(?::([0-5]?\d))?$/);
  if (stamped) {
    const day = Number(stamped[1]);
    const month = Number(stamped[2]) - 1;
    const yearRaw = stamped[3] ? Number(stamped[3]) : progressToDate(fallbackDayProgress ?? 0.5).getFullYear();
    const year = yearRaw < 100 ? 2000 + yearRaw : yearRaw;
    const hours = Number(stamped[4]);
    const minutes = Number(stamped[5]);
    const seconds = Number(stamped[6] ?? 0);
    const date = new Date(year, month, day, hours, minutes, seconds);
    if (Number.isNaN(date.getTime())) return null;
    const progress = (date.getTime() - archiveOriginMs()) / (TIMELINE_SPAN_SECONDS * 1000);
    return clamp(progress, 0, 1);
  }

  const match = value.trim().match(/^(\d{1,2}):([0-5]?\d)(?::([0-5]?\d))?$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3] ?? 0);
  if (hours > 23) return null;
  const base = progressToDate(fallbackDayProgress ?? 0.5);
  const date = new Date(base.getFullYear(), base.getMonth(), base.getDate(), hours, minutes, seconds);
  const progress = (date.getTime() - archiveOriginMs()) / (TIMELINE_SPAN_SECONDS * 1000);
  return clamp(progress, 0, 1);
}

export function snapTimelineProgress(value: number, viewSpan: number) {
  const step =
    viewSpan > 0.35
      ? 60 * 60
      : viewSpan > 0.12
        ? 15 * 60
        : viewSpan > 0.05
          ? 5 * 60
          : viewSpan > 0.02
            ? 60
            : viewSpan > 0.0008
              ? 15
              : viewSpan > 0.0002
                ? 5
                : 1;
  const seconds = Math.round((value * TIMELINE_SPAN_SECONDS) / step) * step;
  return clamp(seconds / TIMELINE_SPAN_SECONDS, 0, 1);
}

export function formatTimelineZoom(zoom: number) {
  if (zoom < 1) return `${zoom.toFixed(2)}×`;
  if (zoom < 10) return `${zoom.toFixed(2)}×`;
  if (zoom < 100) return `${zoom.toFixed(1)}×`;
  return `${Math.round(zoom)}×`;
}

export function nextTimelineZoomFromWheel(zoom: number, deltaY: number, deltaMode = 0, gain = 1) {
  const unit = deltaMode === 1 ? 16 : deltaMode === 2 ? 320 : 1;
  const pixels = clamp(deltaY * unit, -180, 180);
  if (pixels === 0) return zoom;
  const factor = Math.exp(-pixels * 0.00105 * clamp(gain, 1, 1.7));
  return clamp(zoom * factor, TIMELINE_ZOOM_MIN, TIMELINE_ZOOM_MAX);
}

function isMidnight(date: Date) {
  return date.getHours() === 0 && date.getMinutes() === 0 && date.getSeconds() === 0;
}

function collectAlignedTimes(viewStart: number, viewSpan: number, stepSeconds: number) {
  const startMs = archiveOriginMs() + viewStart * TIMELINE_SPAN_SECONDS * 1000;
  const endMs = archiveOriginMs() + (viewStart + viewSpan) * TIMELINE_SPAN_SECONDS * 1000;
  let cursor = alignStripCursor(new Date(startMs), stepSeconds);
  const times: Date[] = [];
  let guard = 0;
  while (cursor.getTime() <= endMs + 1 && guard < RULER_MAX_TICKS) {
    guard += 1;
    times.push(new Date(cursor));
    cursor = new Date(cursor.getTime() + stepSeconds * 1000);
  }
  return times;
}

function progressFromDate(date: Date) {
  return (date.getTime() - archiveOriginMs()) / (TIMELINE_SPAN_SECONDS * 1000);
}

export function timelineRulerTicks(viewStart: number, viewSpan: number): RulerTick[] {
  const majorStep = chooseStripStepSeconds(viewSpan);
  const minorStep = minorStepSeconds(majorStep);
  const dateOnly = majorStep >= TIMELINE_DAY_SECONDS;
  const majors = collectAlignedTimes(viewStart, viewSpan, majorStep);
  const ticks: RulerTick[] = [];
  const majorTimes = new Set(majors.map((date) => date.getTime()));

  for (const date of majors) {
    const progress = progressFromDate(date);
    const midnight = isMidnight(date);
    if (dateOnly || midnight) {
      ticks.push({
        key: `date-${date.getTime()}`,
        progress,
        kind: "date",
        label: formatTimelineDate(progress),
        labelKind: "date",
      });
    } else {
      ticks.push({
        key: `major-${date.getTime()}`,
        progress,
        kind: "major",
        label: formatStripTimeLabel(date, majorStep),
        labelKind: "time",
      });
    }
  }

  if (minorStep < majorStep) {
    for (const date of collectAlignedTimes(viewStart, viewSpan, minorStep)) {
      if (majorTimes.has(date.getTime())) continue;
      ticks.push({
        key: `minor-${date.getTime()}`,
        progress: progressFromDate(date),
        kind: "minor",
      });
    }
  }

  ticks.sort((a, b) => a.progress - b.progress);

  if (ticks.length === 0) {
    const progress = viewStart + viewSpan / 2;
    ticks.push({
      key: "fallback",
      progress,
      kind: dateOnly ? "date" : "major",
      label: dateOnly ? formatTimelineDate(progress) : formatTimelineClock(progress, majorStep < 60),
      labelKind: dateOnly ? "date" : "time",
    });
  }

  return ticks;
}

export function timelineStripMarks(viewStart: number, viewSpan: number): StripMark[] {
  const dates = timelineRulerTicks(viewStart, viewSpan)
    .filter((tick) => tick.label && tick.labelKind === "date")
    .map((tick) => ({
      key: tick.key,
      progress: tick.progress,
      kind: "date" as const,
      label: tick.label as string,
    }));

  if (dates.length > 0) return dates;

  const progress = viewStart + viewSpan / 2;
  return [
    {
      key: `date-view-${Math.round(progress * 1e6)}`,
      progress,
      kind: "date",
      label: formatTimelineDate(progress),
    },
  ];
}

export function timelineMarks(viewStart: number, viewSpan: number) {
  return timelineStripMarks(viewStart, viewSpan);
}

export function timelineTrackMarks(viewStart: number, viewSpan: number): StripMark[] {
  const step = chooseTrackStepSeconds(viewSpan);
  if (step >= TIMELINE_DAY_SECONDS) return [];

  const marks = collectAlignedTimes(viewStart, viewSpan, step).map((date) => {
    const progress = progressFromDate(date);
    return {
      key: `time-${date.getTime()}`,
      progress,
      kind: "time" as const,
      label: formatStripTimeLabel(date, step),
    };
  });

  if (marks.length === 0) {
    const progress = viewStart + viewSpan / 2;
    return [
      {
        key: "time-fallback",
        progress,
        kind: "time",
        label: formatTimelineClock(progress, step < 60),
      },
    ];
  }

  return marks;
}

const FUTURE_SLACK = 2 / TIMELINE_SPAN_SECONDS;

export function futureViewRegion(viewStart: number, viewSpan: number, now: number) {
  const live = (now - viewStart) / viewSpan;
  if (live >= 1) return null;
  const left = clamp(live, 0, 1);
  const width = Math.min(1 - left, TIMELINE_FUTURE_VIEW_MAX);
  if (width <= 0.002) return null;
  return { left: left * 100, width: width * 100 };
}

export function liveViewRatio(viewStart: number, viewSpan: number, now: number) {
  const live = (now - viewStart) / viewSpan;
  if (live < -0.01 || live > 1.01) return null;
  return clamp(live, 0, 1);
}

export function timelineLabelClearOfLive(
  progress: number,
  viewStart: number,
  viewSpan: number,
  now: number,
  gap = 0.034,
) {
  const live = liveViewRatio(viewStart, viewSpan, now);
  if (live == null) return true;
  return Math.abs((progress - viewStart) / viewSpan - live) >= gap;
}

export function timelineScaleRect(node: HTMLElement | null, selector: string) {
  const scale = node?.querySelector(selector);
  const target = scale instanceof HTMLElement ? scale : node;
  return target?.getBoundingClientRect() ?? null;
}

export function setTimelineDragCursor(kind: "grabbing" | "ew" | null) {
  const root = document.documentElement;
  if (kind) root.dataset.timelineDrag = kind;
  else delete root.dataset.timelineDrag;
}

export function timelineTouchesFuture(opts: {
  now: number;
  playhead: number;
  rangeEnd: number;
  viewStart: number;
}) {
  return (
    opts.playhead > opts.now + FUTURE_SLACK ||
    opts.rangeEnd > opts.now + FUTURE_SLACK ||
    opts.viewStart >= opts.now - FUTURE_SLACK
  );
}

export function pageItems(total: number, current: number): Array<number | "gap"> {
  if (total <= 7) return Array.from({ length: total }, (_, index) => index);

  const items: Array<number | "gap"> = [];
  const push = (value: number | "gap") => {
    if (items[items.length - 1] === value) return;
    items.push(value);
  };

  push(0);
  const start = Math.max(1, current - 1);
  const end = Math.min(total - 2, current + 1);

  if (start > 1) push("gap");
  for (let pageIndex = start; pageIndex <= end; pageIndex++) push(pageIndex);
  if (end < total - 2) push("gap");
  push(total - 1);

  return items;
}
