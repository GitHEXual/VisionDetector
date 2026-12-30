import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useSearchParams } from "react-router-dom";
import { DashChrome } from "../components/DashChrome";
import { ArchiveVideo, type ArchiveSegment } from "../components/ArchiveVideo";
import { api, type PublicCamera } from "../api/client";
import { readCamerasCache, writeCamerasCache } from "../api/sessionCache";
import { appUrl } from "../api/prefix";
import { useSession } from "../auth/session";
import { TimelineDock, readTimelineOpen, writeTimelineOpen } from "../components/TimelineDock";
import { TimelineFragmentMark, TimelineGuides } from "../components/TimelineGuides";
import {
  PLAYBACK_SPEEDS,
  TIMELINE_RANGE_MIN,
  TIMELINE_SPAN_SECONDS,
  TIMELINE_ZOOM_MAX,
  TIMELINE_ZOOM_MIN,
  archiveOriginMs,
  clamp,
  clampRangeToLive,
  clampViewStart,
  dateToProgress,
  formatTimelineStamp,
  formatTimelineZoom,
  hoursAgoTimelineProgress,
  nowTimelineProgress,
  progressForAvailableSegment,
  parseTimelineClock,
  progressToDate,
  snapTimelineProgress,
  setTimelineDragCursor,
  timelineLabelClearOfLive,
  timelineMarks,
  timelineRulerTicks,
  timelineTrackMarks,
  timelineScaleRect,
  timelineTouchesFuture,
  type PlaybackSpeed,
  type RecordingRange,
  type StripPanState,
  type TimelineDragMode,
  type TimelineDragState,
} from "./cameraTimeline";
import { useTimelineWheelZoom } from "./useTimelineWheelZoom";
import "./dashboard.css";
import "./cameras.css";
import "./archive.css";

const MAX_DOWNLOAD_SEC = 3600;

function readArchiveJump(params: URLSearchParams) {
  const camera = (params.get("camera") || "").trim();
  const from = Number(params.get("from"));
  const to = Number(params.get("to"));
  if (!camera || !Number.isFinite(from) || from <= 0) return null;
  return {
    camera,
    from,
    to: Number.isFinite(to) && to > from ? to : from + 4,
  };
}

export function ArchivePage() {
  const { can } = useSession();
  const canArchive = can("archive.view");
  const [searchParams] = useSearchParams();
  const jump = useMemo(() => readArchiveJump(searchParams), [searchParams]);
  const [cameras, setCameras] = useState<PublicCamera[]>(() => readCamerasCache() ?? []);
  const [listReady, setListReady] = useState(() => Boolean(readCamerasCache()?.length));
  const [cameraId, setCameraId] = useState(() => jump?.camera || readCamerasCache()?.[0]?.id || "");
  const [error, setError] = useState("");
  const [isPlaying, setIsPlaying] = useState(false);
  const [timelineOpen, setTimelineOpen] = useState(() => readTimelineOpen("archive"));
  const [speed, setSpeed] = useState<PlaybackSpeed>(1);
  const [progress, setProgress] = useState(() => hoursAgoTimelineProgress(2));
  const [nowProgress, setNowProgress] = useState(() => nowTimelineProgress());
  const [timelineZoom, setTimelineZoom] = useState(8);
  const [timelineViewStart, setTimelineViewStart] = useState(() =>
    clampViewStart(hoursAgoTimelineProgress(2.4), 1 / 8),
  );
  const [rangeStart, setRangeStart] = useState(() => hoursAgoTimelineProgress(2));
  const [rangeEnd, setRangeEnd] = useState(() => nowTimelineProgress());
  const [segments, setSegments] = useState<ArchiveSegment[]>([]);
  const [dvrRange, setDvrRange] = useState<RecordingRange | null>(null);
  const [segmentsReady, setSegmentsReady] = useState(false);
  const [rangeStartDraft, setRangeStartDraft] = useState(() => formatTimelineStamp(hoursAgoTimelineProgress(2)));
  const [rangeEndDraft, setRangeEndDraft] = useState(() => formatTimelineStamp(nowTimelineProgress()));
  const [stripPanning, setStripPanning] = useState(false);
  const [scrubbing, setScrubbing] = useState(false);

  const timelineRef = useRef<HTMLDivElement>(null);
  const timelineStripRef = useRef<HTMLDivElement>(null);
  const timelineViewRef = useRef({ zoom: 8, start: clampViewStart(hoursAgoTimelineProgress(2.4), 1 / 8) });
  const timelineZoomingRef = useRef(false);
  const [zoomEpoch, setZoomEpoch] = useState(0);
  const onTimelineZoomSettled = useCallback(() => setZoomEpoch((value) => value + 1), []);
  const timelineDragRef = useRef<TimelineDragState | null>(null);
  const stripPanRef = useRef<StripPanState | null>(null);
  const timelineManualViewRef = useRef(false);
  const rangeRef = useRef({ start: hoursAgoTimelineProgress(2), end: nowTimelineProgress() });
  const snappedRangeForCamera = useRef<string | null>(null);
  const seekedArchiveFor = useRef("");

  const selectedCamera = cameras.find((camera) => camera.id === cameraId) ?? (jump ? null : cameras[0] ?? null);

  useEffect(() => {
    let cancelled = false;
    const abort = new AbortController();
    const apply = (list: PublicCamera[]) => {
      writeCamerasCache(list);
      setCameras(list);
      setListReady(true);
      if (jump?.camera) {
        if (list.some((camera) => camera.id === jump.camera)) {
          setCameraId(jump.camera);
          setError("");
        } else {
          setCameraId("");
          setError("Камера события недоступна в архиве");
        }
        return;
      }
      if (list[0]) setCameraId((current) => current || list[0].id);
    };
    const run = async () => {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        try {
          const list = await api.cameras(abort.signal);
          if (cancelled) return;
          apply(list);
          return;
        } catch (err) {
          if (cancelled || abort.signal.aborted) return;
          if (attempt === 3) {
            setListReady(true);
            if (!readCamerasCache()?.length) setError(err instanceof Error ? err.message : "Не удалось загрузить камеры");
          } else {
            await new Promise((resolve) => window.setTimeout(resolve, 400 * (attempt + 1)));
          }
        }
      }
    };
    void run();
    return () => {
      cancelled = true;
      abort.abort();
    };
  }, [jump?.camera]);

  useEffect(() => {
    if (!jump) return;
    const padSec = 60;
    const fromMs = (jump.from - padSec) * 1000;
    const toMs = (jump.to + padSec) * 1000;
    const live = nowTimelineProgress();
    const rawStart = dateToProgress(fromMs);
    const rawEnd = dateToProgress(toMs);
    const { start, end } = clampRangeToLive(rawStart, Math.max(rawEnd, rawStart + TIMELINE_RANGE_MIN), live);
    const play = clamp(dateToProgress(jump.from * 1000), start, end);
    const zoom = Math.min(TIMELINE_ZOOM_MAX, Math.max(TIMELINE_ZOOM_MIN, TIMELINE_SPAN_SECONDS / (8 * 60)));
    setRangeStart(start);
    setRangeEnd(end);
    rangeRef.current = { start, end };
    setProgress(play);
    setTimelineZoom(zoom);
    setTimelineViewStart(clampViewStart(play - 1 / zoom / 2, 1 / zoom));
    setIsPlaying(true);
    snappedRangeForCamera.current = jump.camera;
    seekedArchiveFor.current = "";
  }, [jump]);

  const timelineViewSpan = 1 / timelineZoom;
  const timelineMarksList = useMemo(
    () => timelineMarks(timelineViewStart, timelineViewSpan),
    [timelineViewStart, timelineViewSpan],
  );
  const timelineTrackMarksList = useMemo(
    () => timelineTrackMarks(timelineViewStart, timelineViewSpan),
    [timelineViewStart, timelineViewSpan],
  );
  const timelineRulerTicksList = useMemo(
    () => timelineRulerTicks(timelineViewStart, timelineViewSpan),
    [timelineViewStart, timelineViewSpan],
  );

  const playhead = clamp(progress, rangeStart, rangeEnd);
  const thumbInView = (playhead - timelineViewStart) / timelineViewSpan;
  const rangeStartInView = (rangeStart - timelineViewStart) / timelineViewSpan;
  const rangeEndInView = (rangeEnd - timelineViewStart) / timelineViewSpan;
  const fillStartInView = clamp(rangeStartInView, 0, 1);
  const fillEndInView = clamp(thumbInView, 0, 1);
  const fragmentFill =
    fillEndInView > fillStartInView
      ? {
          left: fillStartInView * 100,
          width: (fillEndInView - fillStartInView) * 100,
        }
      : null;
  const rangeVisible =
    rangeEndInView > 0 && rangeStartInView < 1
      ? {
          left: clamp(rangeStartInView, 0, 1) * 100,
          right: (1 - clamp(rangeEndInView, 0, 1)) * 100,
        }
      : null;
  const inFuture = timelineTouchesFuture({
    now: nowProgress,
    playhead,
    rangeEnd,
    viewStart: timelineViewStart,
  });

  useEffect(() => {
    timelineViewRef.current = { zoom: timelineZoom, start: timelineViewStart };
  }, [timelineZoom, timelineViewStart]);

  useEffect(() => {
    const tick = () => setNowProgress(nowTimelineProgress());
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    rangeRef.current = { start: rangeStart, end: rangeEnd };
    if (!timelineDragRef.current) {
      setRangeStartDraft(formatTimelineStamp(rangeStart));
      setRangeEndDraft(formatTimelineStamp(rangeEnd));
    }
  }, [rangeStart, rangeEnd]);

  const playheadTs = progressToDate(playhead).getTime() / 1000;
  const activeSegment = useMemo(() => {
    if (!selectedCamera) return null;
    const nowTs = progressToDate(nowProgress).getTime() / 1000;
    if (playheadTs > nowTs + 2) return null;
    return (
      segments.find((segment) => playheadTs >= segment.started_at && playheadTs <= segment.ended_at + 0.4) ?? null
    );
  }, [segments, selectedCamera, playheadTs, nowProgress]);
  const seekSec = activeSegment ? Math.max(0, playheadTs - activeSegment.started_at) : 0;

  useEffect(() => {
    if (!canArchive || !selectedCamera) {
      setDvrRange(null);
      return;
    }
    const markParams = new URLSearchParams({
      camera_id: selectedCamera.id,
      limit: "1",
      provider: "auto",
      from: String(Math.trunc(archiveOriginMs() / 1000)),
      to: String(Math.trunc(Date.now() / 1000)),
    });
    void api
      .archiveList(markParams)
      .then((marks) => {
        const range = marks.dvr_range as RecordingRange | null | undefined;
        setDvrRange(range && range.from > 0 && range.to >= range.from ? range : null);
        setError(marks.success === false ? String(marks.error || "") : "");
      })
      .catch((err: Error) => {
        setDvrRange(null);
        setError(err.message);
      });
  }, [canArchive, selectedCamera?.id]);

  useEffect(() => {
    if (!dvrRange || !selectedCamera) return;
    if (jump) return;
    if (snappedRangeForCamera.current === selectedCamera.id) return;
    snappedRangeForCamera.current = selectedCamera.id;
    const fromP = dateToProgress(dvrRange.from * 1000);
    const toP = dateToProgress(dvrRange.to * 1000);
    const overlaps = rangeRef.current.end >= fromP && rangeRef.current.start <= toP;
    if (overlaps) return;
    const nextEnd = toP;
    const nextStart = Math.max(fromP, dateToProgress((dvrRange.to - 2 * 3600) * 1000));
    setRangeStart(nextStart);
    setRangeEnd(nextEnd);
    rangeRef.current = { start: nextStart, end: nextEnd };
    setProgress(nextStart);
  }, [dvrRange, selectedCamera?.id, jump]);

  useEffect(() => {
    if (!canArchive || !selectedCamera) {
      setSegments([]);
      setSegmentsReady(false);
      return;
    }
    const rangeParams = new URLSearchParams({
      camera_id: selectedCamera.id,
      limit: "2000",
      provider: "auto",
      from: String(Math.trunc(progressToDate(rangeStart).getTime() / 1000)),
      to: String(Math.trunc(progressToDate(rangeEnd).getTime() / 1000)),
    });
    setSegmentsReady(false);
    void api
      .archiveList(rangeParams)
      .then((range) => {
        setSegments((range.segments as ArchiveSegment[]) || []);
        setError(range.success === false ? String(range.error || "") : "");
      })
      .catch((err: Error) => {
        setSegments([]);
        setError(err.message);
      })
      .finally(() => setSegmentsReady(true));
  }, [canArchive, selectedCamera?.id, rangeStart, rangeEnd]);

  useEffect(() => {
    if (!segmentsReady || !selectedCamera) return;
    const key = `${selectedCamera.id}:${rangeStart}:${rangeEnd}:${segments.length}`;
    if (seekedArchiveFor.current === key) return;
    seekedArchiveFor.current = key;
    const next = progressForAvailableSegment(progress, rangeStart, rangeEnd, segments);
    if (next != null) setProgress(next);
  }, [segmentsReady, selectedCamera?.id, rangeStart, rangeEnd, segments, progress]);

  useEffect(() => {
    if (!isPlaying || !segmentsReady) return;
    if (activeSegment) return;
    const { start, end } = rangeRef.current;
    const endTs = progressToDate(end).getTime() / 1000;
    setProgress((value) => {
      const ts = progressToDate(value).getTime() / 1000;
      const nextSeg = [...segments]
        .filter((segment) => segment.ended_at >= ts && segment.started_at <= endTs)
        .sort((a, b) => a.started_at - b.started_at)[0];
      if (nextSeg) {
        return clamp(dateToProgress(Math.max(nextSeg.started_at, ts) * 1000), start, end);
      }
      setIsPlaying(false);
      return end;
    });
  }, [isPlaying, segmentsReady, activeSegment, segments]);

  useEffect(() => {
    setProgress((value) => clamp(value, rangeStart, rangeEnd));
  }, [rangeStart, rangeEnd]);

  useEffect(() => {
    if (timelineZoomingRef.current) return;
    if (stripPanRef.current || timelineDragRef.current || timelineManualViewRef.current) return;
    const { zoom, start } = timelineViewRef.current;
    const span = 1 / zoom;
    if (progress < start) {
      setTimelineViewStart(clampViewStart(progress, span));
      return;
    }
    if (progress > start + span) {
      setTimelineViewStart(clampViewStart(progress - span, span));
    }
  }, [progress, timelineZoom, zoomEpoch]);

  useTimelineWheelZoom(
    timelineRef,
    timelineStripRef,
    timelineViewRef,
    setTimelineZoom,
    setTimelineViewStart,
    timelineZoomingRef,
    onTimelineZoomSettled,
  );

  const clientXToProgress = (clientX: number) => {
    const rect = timelineScaleRect(timelineRef.current, ".dashTimelineTrackScale");
    if (!rect) return null;
    if (rect.width <= 0) return null;
    const { zoom, start } = timelineViewRef.current;
    const span = 1 / zoom;
    const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
    return clamp(start + ratio * span, 0, 1);
  };

  const setFragmentRange = (start: number, end: number, opts?: { seekStart?: boolean }) => {
    const { start: nextStart, end: nextEnd } = clampRangeToLive(start, end, nowTimelineProgress());
    setRangeStart(nextStart);
    setRangeEnd(nextEnd);
    rangeRef.current = { start: nextStart, end: nextEnd };
    setIsPlaying(false);
    if (opts?.seekStart) setProgress(nextStart);
    else setProgress((value) => clamp(value, nextStart, nextEnd));
  };

  const applyTimelineDrag = (clientX: number, snap = false) => {
    const raw = clientXToProgress(clientX);
    const drag = timelineDragRef.current;
    if (raw == null || !drag) return;

    const next = snap ? snapTimelineProgress(raw, timelineViewSpan) : raw;
    if (Math.abs(next - drag.originProgress) > timelineViewSpan * 0.004) drag.moved = true;

    if (drag.mode === "scrub") {
      const { start, end } = rangeRef.current;
      setProgress(clamp(next, start, end));
      return;
    }

    if (drag.mode === "range-start") {
      const value = clamp(next, 0, drag.originEnd - TIMELINE_RANGE_MIN);
      setFragmentRange(value, drag.originEnd);
      return;
    }

    if (drag.mode === "range-end") {
      const live = nowTimelineProgress();
      const value = clamp(next, drag.originStart + TIMELINE_RANGE_MIN, live);
      setFragmentRange(drag.originStart, value);
      return;
    }

    if (drag.mode === "range-move") {
      const live = nowTimelineProgress();
      const span = drag.originEnd - drag.originStart;
      const delta = next - drag.originProgress;
      const movedStart = clamp(drag.originStart + delta, 0, Math.max(0, live - span));
      setFragmentRange(movedStart, movedStart + span);
      return;
    }

    if (drag.mode === "range-create") {
      const a = drag.originProgress;
      const b = next;
      const start = Math.min(a, b);
      const end = Math.max(a, b);
      const viewSpan = 1 / timelineViewRef.current.zoom;
      const defaultSpan = clamp(viewSpan * 0.22, viewSpan * 0.14, Math.min(viewSpan * 0.4, 0.3));
      if (!drag.moved || end - start < defaultSpan * 0.45) {
        const nextStart = clamp(a - defaultSpan * 0.35, 0, 1 - defaultSpan);
        setFragmentRange(nextStart, nextStart + defaultSpan, { seekStart: true });
        return;
      }
      setFragmentRange(start, end, { seekStart: true });
    }
  };

  const onTimelinePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !canArchive) return;
    const target = event.target as HTMLElement;
    const handle = target.dataset.timelineHandle as TimelineDragMode | undefined;
    const at = clientXToProgress(event.clientX);
    if (at == null) return;

    const { start, end } = rangeRef.current;
    let mode: TimelineDragMode = "range-create";
    if (handle === "range-start" || handle === "range-end" || handle === "scrub") {
      mode = handle;
    } else if (handle === "range-move" || (at >= start && at <= end)) {
      mode = event.shiftKey ? "scrub" : "range-move";
    }

    timelineDragRef.current = {
      mode,
      originProgress: at,
      originStart: start,
      originEnd: end,
      moved: false,
    };
    setScrubbing(mode === "scrub");
    setTimelineDragCursor(mode === "range-start" || mode === "range-end" || mode === "scrub" ? "ew" : "grabbing");
    event.currentTarget.setPointerCapture(event.pointerId);
    applyTimelineDrag(event.clientX, event.altKey);
  };

  const onTimelinePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    applyTimelineDrag(event.clientX, event.altKey);
  };

  const onTimelinePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = timelineDragRef.current;
    if (drag && !drag.moved && (drag.mode === "range-move" || drag.mode === "scrub")) {
      const { start, end } = rangeRef.current;
      setProgress(clamp(drag.originProgress, start, end));
    }
    if (drag && event.altKey) applyTimelineDrag(event.clientX, true);
    timelineDragRef.current = null;
    setScrubbing(false);
    setTimelineDragCursor(null);
    setRangeStartDraft(formatTimelineStamp(rangeRef.current.start));
    setRangeEndDraft(formatTimelineStamp(rangeRef.current.end));
  };

  const onStripPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    stripPanRef.current = {
      originX: event.clientX,
      originViewStart: timelineViewRef.current.start,
    };
    timelineManualViewRef.current = true;
    setStripPanning(true);
    setTimelineDragCursor("grabbing");
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onStripPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pan = stripPanRef.current;
    const strip = timelineStripRef.current;
    if (!pan || !strip || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const width = timelineScaleRect(strip, ".dashTimelineStripTrack")?.width ?? 0;
    if (width <= 0) return;
    const span = 1 / timelineViewRef.current.zoom;
    const delta = ((event.clientX - pan.originX) / width) * span;
    setTimelineViewStart(clampViewStart(pan.originViewStart - delta, span));
  };

  const onStripPointerUp = () => {
    stripPanRef.current = null;
    setStripPanning(false);
    setTimelineDragCursor(null);
  };

  const commitRangeDraft = (edge: "start" | "end") => {
    const fallback = edge === "start" ? rangeStart : rangeEnd;
    const parsed = parseTimelineClock(edge === "start" ? rangeStartDraft : rangeEndDraft, fallback);
    if (parsed == null) {
      setRangeStartDraft(formatTimelineStamp(rangeStart));
      setRangeEndDraft(formatTimelineStamp(rangeEnd));
      return;
    }
    if (edge === "start") setFragmentRange(parsed, rangeEnd, { seekStart: true });
    else setFragmentRange(rangeStart, parsed);
  };

  const nudgeRangeEdge = (edge: "start" | "end", direction: -1 | 1) => {
    const step = Math.max(TIMELINE_RANGE_MIN, timelineViewSpan * 0.02);
    if (edge === "start") setFragmentRange(rangeStart + direction * step, rangeEnd, { seekStart: true });
    else setFragmentRange(rangeStart, rangeEnd + direction * step);
  };

  const fitFragmentInView = () => {
    const span = Math.max(rangeEnd - rangeStart, 1 / TIMELINE_ZOOM_MAX);
    const padded = Math.max(span * 1.35, 1 / TIMELINE_ZOOM_MAX);
    const zoom = clamp(1 / padded, TIMELINE_ZOOM_MIN, TIMELINE_ZOOM_MAX);
    const viewSpan = 1 / zoom;
    const center = (rangeStart + rangeEnd) / 2;
    timelineManualViewRef.current = false;
    setTimelineZoom(zoom);
    setTimelineViewStart(clampViewStart(center - viewSpan / 2, viewSpan));
    setProgress(rangeStart);
    setIsPlaying(canArchive);
  };

  const stepTimeline = (direction: -1 | 1) => {
    const { start, end } = rangeRef.current;
    setIsPlaying(false);
    const step = Math.max(0.002, timelineViewSpan * 0.04);
    setProgress((value) => clamp(value + direction * step, start, end));
  };

  const togglePlayFragment = () => {
    if (!canArchive) return;
    if (isPlaying) {
      setIsPlaying(false);
      return;
    }
    const { start, end } = rangeRef.current;
    setProgress((value) => {
      if (value < start || value >= end - 1e-6) return start;
      return clamp(value, start, end);
    });
    setIsPlaying(true);
  };

  const downloadFragment = () => {
    const startTs = progressToDate(rangeStart).getTime() / 1000;
    const endTs = progressToDate(rangeEnd).getTime() / 1000;
    const match =
      segments.find((segment) => segment.started_at <= startTs && segment.ended_at >= startTs) ??
      segments.find((segment) => segment.started_at >= startTs && segment.started_at <= endTs) ??
      activeSegment;
    if (!match) return;
    const duration = Math.round(match.duration_sec || match.ended_at - match.started_at);
    if (duration > MAX_DOWNLOAD_SEC) return;
    const href = match.mp4_url
      ? appUrl(`${match.mp4_url}${match.mp4_url.includes("?") ? "&" : "?"}download=1`)
      : match.url
        ? appUrl(match.url)
        : "";
    if (!href) return;
    const link = document.createElement("a");
    link.href = href;
    link.download = `fragment_${selectedCamera?.id ?? "cam"}.mp4`;
    link.click();
  };

  const onArchiveTime = useCallback(
    (secondsFromStart: number) => {
      if (!activeSegment || !isPlaying) return;
      const ts = (activeSegment.started_at + secondsFromStart) * 1000;
      const next = dateToProgress(ts);
      const { start, end } = rangeRef.current;
      if (next >= end) {
        setIsPlaying(false);
        setProgress(end);
        return;
      }
      setProgress(clamp(next, start, end));
    },
    [activeSegment, isPlaying],
  );

  const jumpToNow = () => {
    const end = nowTimelineProgress();
    const start = hoursAgoTimelineProgress(2);
    setFragmentRange(start, end, { seekStart: true });
    setTimelineZoom(8);
    setTimelineViewStart(clampViewStart(hoursAgoTimelineProgress(2.4), 1 / 8));
  };

  return (
    <div className="dash dash--archive">
      <DashChrome kicker="Хранение" title="Архив" />
      <div className="toolbar archiveToolbar">
        <select
          value={selectedCamera?.id ?? ""}
          onChange={(event) => {
            setCameraId(event.target.value);
            setIsPlaying(false);
          }}
        >
          {!selectedCamera ? <option value="">{listReady ? "Камера не выбрана" : "Загрузка камер…"}</option> : null}
          {cameras.map((cam) => (
            <option key={cam.id} value={cam.id}>
              {cam.name}
            </option>
          ))}
        </select>
        {error ? <span className="muted">{error}</span> : null}
      </div>

      <section className={`archiveStage${timelineOpen ? "" : " is-timeline-collapsed"}`}>
        <div className="archivePlayer">
          {activeSegment ? (
            <ArchiveVideo
              segment={activeSegment}
              playing={isPlaying}
              speed={speed}
              seekSec={seekSec}
              onTime={onArchiveTime}
            />
          ) : (
            <div className="archivePlayerEmpty">
              {!segmentsReady ? "Загрузка архива" : playhead > nowProgress ? "Фрагмент позже Live" : "Нет записи"}
            </div>
          )}
        </div>

        <TimelineDock
          open={timelineOpen}
          onToggle={() => {
            setTimelineOpen((open) => {
              const next = !open;
              writeTimelineOpen("archive", next);
              return next;
            });
          }}
        >
        <div className={`dashTimeline${inFuture ? " is-future" : ""}`}>
          <div className="dashTimelineRangeBar">
            <div className="dashTimelineRangeEditor" aria-label="Границы фрагмента">
              <button
                type="button"
                className="dashTimelineNudge"
                aria-label="Сдвинуть начало влево"
                onClick={() => nudgeRangeEdge("start", -1)}
              >
                ‹
              </button>
              <label className="dashTimelineTimeField">
                <span>Начало</span>
                <input
                  value={rangeStartDraft}
                  onChange={(event) => setRangeStartDraft(event.target.value)}
                  onBlur={() => commitRangeDraft("start")}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                  }}
                />
              </label>
              <button
                type="button"
                className="dashTimelineNudge"
                aria-label="Сдвинуть начало вправо"
                onClick={() => nudgeRangeEdge("start", 1)}
              >
                ›
              </button>

              <span className="dashTimelineRangeSep">—</span>

              <button
                type="button"
                className="dashTimelineNudge"
                aria-label="Сдвинуть конец влево"
                onClick={() => nudgeRangeEdge("end", -1)}
              >
                ‹
              </button>
              <label className="dashTimelineTimeField">
                <span>Конец</span>
                <input
                  value={rangeEndDraft}
                  onChange={(event) => setRangeEndDraft(event.target.value)}
                  onBlur={() => commitRangeDraft("end")}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                  }}
                />
              </label>
              <button
                type="button"
                className="dashTimelineNudge"
                aria-label="Сдвинуть конец вправо"
                onClick={() => nudgeRangeEdge("end", 1)}
              >
                ›
              </button>
            </div>
          </div>

          <div
            ref={timelineStripRef}
            className={`dashTimelineStrip${stripPanning ? " is-panning" : ""}`}
            aria-label="Временная шкала. Потяните, чтобы сдвинуть таймлайн"
            title="Потяните шкалу, чтобы сдвинуть таймлайн"
            tabIndex={0}
            onPointerDown={onStripPointerDown}
            onPointerMove={onStripPointerMove}
            onPointerUp={onStripPointerUp}
            onPointerCancel={onStripPointerUp}
          >
            <div className="dashTimelineStripTrack">
              <TimelineGuides
                viewStart={timelineViewStart}
                viewSpan={timelineViewSpan}
                now={nowProgress}
                variant="strip"
              />
              {timelineRulerTicksList.map((tick) => {
                const left = ((tick.progress - timelineViewStart) / timelineViewSpan) * 100;
                if (left < -4 || left > 104) return null;
                const labeled = Boolean(
                  tick.labelKind === "date" &&
                    tick.label &&
                    timelineMarksList.some((mark) => mark.key === tick.key) &&
                    timelineLabelClearOfLive(tick.progress, timelineViewStart, timelineViewSpan, nowProgress),
                );
                return (
                  <div
                    key={tick.key}
                    className={`dashTimelineStripMark is-${tick.kind}`}
                    style={{ left: `${left}%` }}
                  >
                    {labeled ? <span className="dashTimelineStripLabel">{tick.label}</span> : null}
                    <span className="dashTimelineStripTick" />
                  </div>
                );
              })}
              {timelineMarksList
                .filter((mark) => !timelineRulerTicksList.some((tick) => tick.key === mark.key))
                .map((mark) => {
                  const left = ((mark.progress - timelineViewStart) / timelineViewSpan) * 100;
                  if (left < -4 || left > 104) return null;
                  if (!timelineLabelClearOfLive(mark.progress, timelineViewStart, timelineViewSpan, nowProgress)) return null;
                  return (
                    <div
                      key={mark.key}
                      className="dashTimelineStripMark is-date"
                      style={{ left: `${left}%` }}
                    >
                      <span className="dashTimelineStripLabel">{mark.label}</span>
                      <span className="dashTimelineStripTick" />
                    </div>
                  );
                })}
            </div>
            <div className="dashTimelineStripPan" aria-hidden>
              <span className="dashTimelineStripPanArrow is-left">‹</span>
              <span className="dashTimelineStripPanArrow is-right">›</span>
            </div>
          </div>

          <div
            ref={timelineRef}
            className="dashTimelineTrack"
            role="slider"
            aria-label="Таймлайн архива"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(playhead * 100)}
            tabIndex={0}
            onPointerDown={onTimelinePointerDown}
            onPointerMove={onTimelinePointerMove}
            onPointerUp={onTimelinePointerUp}
            onPointerCancel={onTimelinePointerUp}
            onKeyDown={(event) => {
              if (event.key === "ArrowLeft") stepTimeline(-1);
              if (event.key === "ArrowRight") stepTimeline(1);
            }}
          >
            <div className="dashTimelineTrackScale">
            <div className="dashTimelineRuler" aria-hidden>
              {timelineRulerTicksList.map((tick) => {
                const left = ((tick.progress - timelineViewStart) / timelineViewSpan) * 100;
                if (left < -2 || left > 102) return null;
                return <span key={tick.key} className={`dashTimelineRulerTick is-${tick.kind}`} style={{ left: `${left}%` }} />;
              })}
            </div>
            <TimelineGuides
              viewStart={timelineViewStart}
              viewSpan={timelineViewSpan}
              now={nowProgress}
              variant="track"
            />
            <TimelineFragmentMark
              rangeStart={rangeStart}
              rangeEnd={rangeEnd}
              viewStart={timelineViewStart}
              viewSpan={timelineViewSpan}
            />
            {rangeVisible ? (
              <div
                className="dashTimelineRange"
                style={{ left: `${rangeVisible.left}%`, right: `${rangeVisible.right}%` }}
                data-timeline-handle="range-move"
              >
                <div className="dashTimelineRangeBody" data-timeline-handle="range-move" />
                {rangeStartInView >= -0.05 && rangeStartInView <= 1.05 ? (
                  <button
                    type="button"
                    className="dashTimelineHandle dashTimelineHandle--start"
                    data-timeline-handle="range-start"
                    aria-label="Начало фрагмента"
                  >
                    <span className="dashTimelineHandleLabel">{formatTimelineStamp(rangeStart, false)}</span>
                  </button>
                ) : null}
                {rangeEndInView >= -0.05 && rangeEndInView <= 1.05 ? (
                  <button
                    type="button"
                    className="dashTimelineHandle dashTimelineHandle--end"
                    data-timeline-handle="range-end"
                    aria-label="Конец фрагмента"
                  >
                    <span className="dashTimelineHandleLabel">{formatTimelineStamp(rangeEnd, false)}</span>
                  </button>
                ) : null}
              </div>
            ) : null}
            {fragmentFill ? (
              <div
                className="dashTimelineFill"
                style={{ left: `${fragmentFill.left}%`, width: `${fragmentFill.width}%` }}
              />
            ) : null}
            {thumbInView >= -0.02 && thumbInView <= 1.02 ? (
              <button
                type="button"
                className={`dashTimelineThumb${scrubbing ? " is-scrubbing" : ""}`}
                style={{ left: `${clamp(thumbInView, 0, 1) * 100}%` }}
                data-timeline-handle="scrub"
                aria-label="Ползунок воспроизведения"
              >
                <span className="dashTimelineHandleLabel dashTimelineThumbLabel">
                  {formatTimelineStamp(playhead, false)}
                </span>
              </button>
            ) : null}
            <div className="dashTimelineMarks" aria-hidden>
              {timelineTrackMarksList.map((mark) => {
                const left = ((mark.progress - timelineViewStart) / timelineViewSpan) * 100;
                if (left < -4 || left > 104) return null;
                if (!timelineLabelClearOfLive(mark.progress, timelineViewStart, timelineViewSpan, nowProgress)) return null;
                const edge = left < 6 ? " is-start" : left > 94 ? " is-end" : "";
                return (
                  <span key={mark.key} className={`is-time${edge}`} style={{ left: `${left}%` }}>
                    {mark.label}
                  </span>
                );
              })}
            </div>
            </div>
          </div>
          {inFuture ? (
            <div className="dashTimelineFutureNote" role="status">
              Фрагмент позже Live — запись доступна только до Live
            </div>
          ) : null}
          <div className="dashTimelineHint is-drag">
            Потяните верхнюю шкалу влево или вправо · края фрагмента · протяните вне выделения для нового · Alt — привязка
          </div>

          <div className="dashTimelineMeta">
            <span className="dashTimelineMode">Архив</span>
            <span className="dashTimelineZoom">
              {formatTimelineZoom(timelineZoom)}
            </span>
            <span className="dashTimelineClock">{formatTimelineStamp(playhead)}</span>
          </div>

          <div className="dashTimelineControls">
            <div className="dashTimelineSpeeds" role="group" aria-label="Скорость">
              {PLAYBACK_SPEEDS.map((value) => (
                <button
                  key={value}
                  type="button"
                  className={speed === value ? "is-active" : undefined}
                  onClick={() => {
                    setSpeed(value);
                    if (!isPlaying) togglePlayFragment();
                    else setIsPlaying(true);
                  }}
                >
                  {value}×
                </button>
              ))}
            </div>

            <div className="dashTimelineTransport">
              <button type="button" className="dashTimelineBtn" aria-label="Назад" onClick={() => stepTimeline(-1)}>
                <svg viewBox="0 0 24 24" aria-hidden>
                  <path d="M14.8 5.5 8.2 12l6.6 6.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" />
                  <path d="M7.4 5.8v12.4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" />
                </svg>
              </button>
              <button
                type="button"
                className={`dashTimelineBtn dashTimelinePlay${isPlaying ? " is-active" : ""}`}
                aria-label={isPlaying ? "Пауза" : "Воспроизведение"}
                onClick={togglePlayFragment}
              >
                {isPlaying ? (
                  <svg viewBox="0 0 24 24" aria-hidden>
                    <path d="M8 5.5h2.6v13H8zM13.4 5.5H16v13h-2.6z" fill="currentColor" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" aria-hidden>
                    <path d="M8.5 5.2v13.6L19 12 8.5 5.2z" fill="currentColor" />
                  </svg>
                )}
              </button>
              <button type="button" className="dashTimelineBtn" aria-label="Вперёд" onClick={() => stepTimeline(1)}>
                <svg viewBox="0 0 24 24" aria-hidden>
                  <path d="M9.2 5.5 15.8 12 9.2 18.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" />
                  <path d="M16.6 5.8v12.4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" />
                </svg>
              </button>
            </div>

            <div className="dashTimelineActions">
              <button type="button" className="dashTimelineDownload" onClick={fitFragmentInView}>
                Показать фрагмент
              </button>
              <button type="button" className="dashTimelineDownload" onClick={downloadFragment}>
                <svg viewBox="0 0 24 24" aria-hidden>
                  <path
                    d="M12 4v10m0 0 4-4m-4 4-4-4M5 18h14"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                Скачать фрагмент
              </button>
              <button type="button" className="dashTimelineLive" onClick={jumpToNow}>
                <i className="dashTimelineLiveDot" aria-hidden />
                Сейчас
              </button>
            </div>
          </div>
        </div>
        </TimelineDock>
      </section>
    </div>
  );
}
