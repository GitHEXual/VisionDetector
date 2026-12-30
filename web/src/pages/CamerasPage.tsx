import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { DashChrome } from "../components/DashChrome";
import { CameraMap } from "../components/CameraMap";
import { ArchiveVideo, type ArchiveSegment } from "../components/ArchiveVideo";
import { api, type PublicCamera } from "../api/client";
import { readCamerasCache, writeCamerasCache } from "../api/sessionCache";
import { appUrl } from "../api/prefix";
import { useSession } from "../auth/session";
import { TimelineDock, readTimelineOpen, writeTimelineOpen } from "../components/TimelineDock";
import { MarqueeName } from "../components/MarqueeName";
import { TimelineFragmentMark, TimelineGuides } from "../components/TimelineGuides";
import { CamerasManage } from "./CamerasManage";
import {
  PLAYBACK_SPEEDS,
  TIMELINE_RANGE_MIN,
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
  pageItems,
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
import { useLiveGridFrames } from "../components/useLiveGridFrames";
import "./dashboard.css";
import "./cameras.css";

type CameraStatus = "online" | "offline" | "alarm";

type GridLayout = {
  id: string;
  label: string;
  cols: number;
  rows: number;
};

type AssetGroup = {
  id: string;
  name: string;
  kind: "site" | "zone";
  cameraIds: string[];
};

const GRID_LAYOUTS: GridLayout[] = [
  { id: "1", label: "1 камера", cols: 1, rows: 1 },
  { id: "2x2", label: "2×2", cols: 2, rows: 2 },
  { id: "3x2", label: "3×2", cols: 3, rows: 2 },
  { id: "3x3", label: "3×3", cols: 3, rows: 3 },
  { id: "4x4", label: "4×4", cols: 4, rows: 4 },
  { id: "5x5", label: "5×5", cols: 5, rows: 5 },
];

const PRESET_KEY = "turnpike.cameraPresets.v1";
const MAX_DOWNLOAD_SEC = 3600;

const statusLabel: Record<CameraStatus, string> = {
  online: "Online",
  offline: "Offline",
  alarm: "Alarm",
};

type Preset = { name: string; ids: string[] };

function statusClass(status: CameraStatus) {
  return `dashStatus dashStatus--${status}`;
}

function cameraCode(camera: PublicCamera) {
  return camera.id.toUpperCase();
}

function cameraLocation(camera: PublicCamera) {
  return camera.protect_id != null ? `Объект ${camera.protect_id}` : "Без объекта";
}

function defaultStatus(camera: PublicCamera): CameraStatus {
  if (!camera.has_stream && !camera.has_rtsp && !camera.flussonic_stream) return "offline";
  return "offline";
}

function GridLayoutIcon({ cols, rows }: { cols: number; rows: number }) {
  const size = 20;
  const gap = cols >= 5 || rows >= 5 ? 1 : cols >= 4 || rows >= 4 ? 1.25 : 1.5;
  const cell = Math.min((size - gap * (cols - 1)) / cols, (size - gap * (rows - 1)) / rows);
  const gridW = cell * cols + gap * (cols - 1);
  const gridH = cell * rows + gap * (rows - 1);
  const ox = (size - gridW) / 2;
  const oy = (size - gridH) / 2;

  return (
    <svg className="gridIcon" viewBox={`0 0 ${size} ${size}`} width={size} height={size} aria-hidden>
      {Array.from({ length: rows * cols }, (_, index) => {
        const c = index % cols;
        const r = Math.floor(index / cols);
        return (
          <rect
            key={index}
            x={ox + c * (cell + gap)}
            y={oy + r * (cell + gap)}
            width={cell}
            height={cell}
            fill="currentColor"
          />
        );
      })}
    </svg>
  );
}

function CameraTile({
  camera,
  status,
  live,
  future,
  snapshotTick,
  liveSrc,
  archive,
  onFeed,
}: {
  camera: PublicCamera;
  status: CameraStatus;
  live: boolean;
  future?: boolean;
  snapshotTick: number;
  liveSrc?: string;
  archive: {
    segment: ArchiveSegment | null;
    playing: boolean;
    speed: number;
    seekSec: number;
    onTime: (secondsFromStart: number) => void;
  } | null;
  onFeed: (id: string, status: CameraStatus) => void;
}) {
  const showArchive = !live && archive;
  const showLive = live && (camera.has_stream || camera.has_rtsp || Boolean(camera.flussonic_stream));
  const [pictureReady, setPictureReady] = useState(false);
  const usesLiveGrid = Boolean(camera.has_rtsp && !camera.mjpeg_url);
  const imgRef = useRef<HTMLImageElement>(null);
  const snapshotSrc =
    !usesLiveGrid && !camera.mjpeg_url ? appUrl(`/cameras/api/${camera.id}/snapshot?t=${snapshotTick}`) : "";
  const feedSrc = camera.mjpeg_url || liveSrc || snapshotSrc;
  useEffect(() => {
    setPictureReady(false);
  }, [camera.id, live]);
  useEffect(() => {
    return () => {
      const img = imgRef.current;
      if (!img) return;
      img.removeAttribute("src");
    };
  }, []);
  const hasPicture = Boolean(
    (showLive && (pictureReady || status === "online" || Boolean(liveSrc))) || (showArchive && archive?.segment),
  );
  const tileStatus = showLive && (liveSrc || pictureReady) && status !== "alarm" ? "online" : status;

  return (
    <article className={`cameraTile cameraTile--${tileStatus}`}>
      <div className={`cameraTileFeed${hasPicture ? " is-live" : ""}`} aria-hidden>
        {showLive && feedSrc ? (
          <img
            ref={imgRef}
            src={feedSrc}
            alt=""
            onLoad={() => {
              setPictureReady(true);
              onFeed(camera.id, "online");
            }}
            onError={() => {
              setPictureReady(false);
              if (liveSrc) return;
            }}
          />
        ) : null}
        {showArchive && archive?.segment ? (
          <ArchiveVideo
            segment={archive.segment}
            playing={archive.playing}
            speed={archive.speed}
            seekSec={archive.seekSec}
            onTime={archive.onTime}
            muted
          />
        ) : null}
        <div className="cameraTileNoise" />
        <div className="cameraTileMark">{live ? "NO SIGNAL" : future ? "ПОЗЖЕ" : "НЕТ ЗАПИСИ"}</div>
      </div>
      <footer className="cameraTileMeta">
        <div>
          <div className="cameraTileName">{camera.name}</div>
          <div className="cameraTileCode">
            {cameraCode(camera)} · {cameraLocation(camera)}
          </div>
        </div>
        <span className={`cameraTileStatus cameraTileStatus--${tileStatus}`}>
          <i aria-hidden />
          {statusLabel[tileStatus]}
        </span>
      </footer>
    </article>
  );
}

export function CamerasPage() {
  const { can } = useSession();
  const canArchive = can("archive.view");
  const [cameras, setCameras] = useState<PublicCamera[]>(() => readCamerasCache() ?? []);
  const [listReady, setListReady] = useState(() => Boolean(readCamerasCache()?.length));
  const [feedStatus, setFeedStatus] = useState<Record<string, CameraStatus>>({});
  const [snapshotTick, setSnapshotTick] = useState(Date.now());
  const [error, setError] = useState("");
  const [manageOpen, setManageOpen] = useState(false);
  const [showMap, setShowMap] = useState(false);
  const [presets, setPresets] = useState<Preset[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(PRESET_KEY) || "[]") as Preset[];
    } catch {
      return [];
    }
  });
  const [selectedAssetId, setSelectedAssetId] = useState("asset-all");
  const [expandedAssetId, setExpandedAssetId] = useState<string | null>("asset-all");
  const [addingAsset, setAddingAsset] = useState(false);
  const [assetDraftName, setAssetDraftName] = useState("");
  const [assetDraftError, setAssetDraftError] = useState("");
  const [query, setQuery] = useState("");
  const [layoutId, setLayoutId] = useState("3x3");
  const [layoutMenuOpen, setLayoutMenuOpen] = useState(false);
  const [selectedCameraId, setSelectedCameraId] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [timelineOpen, setTimelineOpen] = useState(() => readTimelineOpen("cameras"));
  const [isLive, setIsLive] = useState(true);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState<PlaybackSpeed>(1);
  const [progress, setProgress] = useState(() => nowTimelineProgress());
  const [nowProgress, setNowProgress] = useState(() => nowTimelineProgress());
  const [timelineZoom, setTimelineZoom] = useState(1);
  const [timelineViewStart, setTimelineViewStart] = useState(0);
  const [rangeStart, setRangeStart] = useState(() => hoursAgoTimelineProgress(2));
  const [rangeEnd, setRangeEnd] = useState(() => nowTimelineProgress());
  const [segments, setSegments] = useState<ArchiveSegment[]>([]);
  const [dvrRange, setDvrRange] = useState<RecordingRange | null>(null);
  const [segmentsReady, setSegmentsReady] = useState(false);
  const mainRef = useRef<HTMLElement>(null);
  const layoutMenuRef = useRef<HTMLDivElement>(null);
  const timelineRef = useRef<HTMLDivElement>(null);
  const timelineStripRef = useRef<HTMLDivElement>(null);
  const timelineViewRef = useRef({ zoom: TIMELINE_ZOOM_MIN, start: 0 });
  const timelineZoomingRef = useRef(false);
  const [zoomEpoch, setZoomEpoch] = useState(0);
  const onTimelineZoomSettled = useCallback(() => setZoomEpoch((value) => value + 1), []);
  const timelineDragRef = useRef<TimelineDragState | null>(null);
  const stripPanRef = useRef<StripPanState | null>(null);
  const timelineManualViewRef = useRef(false);
  const rangeRef = useRef({ start: hoursAgoTimelineProgress(2), end: nowTimelineProgress() });
  const snappedRangeForCamera = useRef<string | null>(null);
  const seekedArchiveFor = useRef("");
  const layoutBeforeCameraFs = useRef("3x3");
  const pageBeforeCameraFs = useRef(0);
  const restoringFromCameraFs = useRef(false);
  const cameraFullscreen = useRef(false);
  const [rangeStartDraft, setRangeStartDraft] = useState(() => formatTimelineStamp(hoursAgoTimelineProgress(2)));
  const [rangeEndDraft, setRangeEndDraft] = useState(() => formatTimelineStamp(nowTimelineProgress()));
  const [stripPanning, setStripPanning] = useState(false);
  const [scrubbing, setScrubbing] = useState(false);

  const load = useCallback(async () => {
    try {
      const list = await api.cameras();
      writeCamerasCache(list);
      setCameras(list);
      setListReady(true);
      setError("");
    } catch (err) {
      if (!readCamerasCache()?.length) {
        setError(err instanceof Error ? err.message : "Не удалось загрузить камеры");
      }
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const abort = new AbortController();
    const run = async () => {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        if (cancelled) return;
        try {
          const list = await api.cameras(abort.signal);
          if (cancelled) return;
          writeCamerasCache(list);
          setCameras(list);
          setListReady(true);
          setError("");
          return;
        } catch (err) {
          if (cancelled || abort.signal.aborted) return;
          if (attempt === 3 && !readCamerasCache()?.length) {
            setError(err instanceof Error ? err.message : "Не удалось загрузить камеры");
            setListReady(true);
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
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => setSnapshotTick(Date.now()), 10000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const tick = () => {
      const now = nowTimelineProgress();
      setNowProgress(now);
      if (isLive) setProgress(now);
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [isLive]);

  const cameraById = useCallback(
    (id: string) => cameras.find((camera) => camera.id === id) ?? null,
    [cameras],
  );

  const liveGridFramesRef = useRef<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;
    const pullStatus = async () => {
      try {
        const payload = await api.cameraStatus();
        if (cancelled) return;
        setFeedStatus((current) => {
          const next = { ...current };
          for (const [id, status] of Object.entries(payload.items || {})) {
            if (next[id] === "alarm") continue;
            if (status === "offline" && (next[id] === "online" || liveGridFramesRef.current[id])) continue;
            next[id] = status;
          }
          return next;
        });
      } catch {
        // Keep the last known statuses if the probe endpoint is briefly unavailable.
      }
    };
    void pullStatus();
    const id = window.setInterval(() => void pullStatus(), 8000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [cameras.length]);

  const assets = useMemo<AssetGroup[]>(() => {
    const groups: AssetGroup[] = [
      { id: "asset-all", name: "Все камеры", kind: "site", cameraIds: cameras.map((camera) => camera.id) },
    ];
    const byProtect = new Map<number, string[]>();
    const orphan: string[] = [];
    for (const camera of cameras) {
      if (camera.protect_id == null) orphan.push(camera.id);
      else {
        const list = byProtect.get(camera.protect_id) ?? [];
        list.push(camera.id);
        byProtect.set(camera.protect_id, list);
      }
    }
    for (const [protectId, cameraIds] of [...byProtect.entries()].sort((a, b) => a[0] - b[0])) {
      groups.push({
        id: `protect-${protectId}`,
        name: `Объект ${protectId}`,
        kind: "zone",
        cameraIds,
      });
    }
    if (orphan.length) {
      groups.push({ id: "protect-none", name: "Без объекта", kind: "zone", cameraIds: orphan });
    }
    for (const preset of presets) {
      groups.push({
        id: `preset-${preset.name}`,
        name: preset.name,
        kind: "zone",
        cameraIds: preset.ids.filter((id) => cameras.some((camera) => camera.id === id)),
      });
    }
    return groups;
  }, [cameras, presets]);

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

  const playhead = isLive ? progress : clamp(progress, rangeStart, rangeEnd);
  const thumbInView = (playhead - timelineViewStart) / timelineViewSpan;
  const rangeStartInView = (rangeStart - timelineViewStart) / timelineViewSpan;
  const rangeEndInView = (rangeEnd - timelineViewStart) / timelineViewSpan;
  const fillStartInView = clamp(rangeStartInView, 0, 1);
  const fillEndInView = clamp(thumbInView, 0, 1);
  const fragmentFill =
    !isLive && fillEndInView > fillStartInView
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

  const layout = GRID_LAYOUTS.find((item) => item.id === layoutId) ?? GRID_LAYOUTS[3];
  const selectedAsset = assets.find((asset) => asset.id === selectedAssetId) ?? assets[0];
  const capacity = layout.cols * layout.rows;

  const filteredCameras = useMemo(() => {
    const list = (selectedAsset?.cameraIds ?? [])
      .map((id) => cameraById(id))
      .filter((camera): camera is PublicCamera => Boolean(camera));
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (camera) =>
        camera.name.toLowerCase().includes(q) ||
        camera.id.toLowerCase().includes(q) ||
        cameraLocation(camera).toLowerCase().includes(q),
    );
  }, [selectedAsset, query, cameraById]);

  const totalPages = Math.max(1, Math.ceil(filteredCameras.length / capacity) || 1);
  const safePage = Math.min(page, totalPages - 1);
  const pagerItems = useMemo(() => pageItems(totalPages, safePage), [totalPages, safePage]);

  const visibleCameras = useMemo(() => {
    if (filteredCameras.length === 0) return [];
    const start = safePage * capacity;
    return filteredCameras.slice(start, start + capacity);
  }, [filteredCameras, capacity, safePage]);

  const selectedCamera =
    (selectedCameraId ? cameraById(selectedCameraId) : null) ?? visibleCameras[0] ?? filteredCameras[0] ?? null;
  const liveGridIds = useMemo(() => {
    if (showMap) return [];
    return visibleCameras
      .filter((camera) => {
        const tileLive = isLive || selectedCamera?.id !== camera.id;
        return tileLive && camera.has_rtsp && !camera.mjpeg_url;
      })
      .map((camera) => camera.id);
  }, [showMap, visibleCameras, isLive, selectedCamera?.id]);
  const liveGridFrames = useLiveGridFrames(liveGridIds, !showMap && liveGridIds.length > 0);
  liveGridFramesRef.current = liveGridFrames;

  const statusOf = useCallback(
    (camera: PublicCamera): CameraStatus => {
      const known = feedStatus[camera.id] ?? defaultStatus(camera);
      if (known === "alarm") return "alarm";
      if (liveGridFrames[camera.id]) return "online";
      return known;
    },
    [feedStatus, liveGridFrames],
  );

  useEffect(() => {
    const ids = Object.keys(liveGridFrames);
    if (!ids.length) return;
    setFeedStatus((current) => {
      let changed = false;
      const next = { ...current };
      for (const id of ids) {
        if (next[id] === "alarm" || next[id] === "online") continue;
        next[id] = "online";
        changed = true;
      }
      return changed ? next : current;
    });
  }, [liveGridFrames]);

  useEffect(() => {
    setPage(0);
  }, [selectedAssetId, query]);

  useEffect(() => {
    if (cameraFullscreen.current || restoringFromCameraFs.current) return;
    setPage(0);
  }, [layoutId]);

  useEffect(() => {
    if (restoringFromCameraFs.current) {
      restoringFromCameraFs.current = false;
      return;
    }
    if (page !== safePage) setPage(safePage);
  }, [page, safePage]);

  const onlineCount = cameras.filter((camera) => statusOf(camera) === "online").length;
  const alarmCount = cameras.filter((camera) => statusOf(camera) === "alarm").length;
  const offlineCount = cameras.filter((camera) => statusOf(camera) === "offline").length;

  useEffect(() => {
    const onFullscreenChange = () => {
      const active = document.fullscreenElement === mainRef.current;
      setIsFullscreen(active);
      if (!active && cameraFullscreen.current) {
        cameraFullscreen.current = false;
        restoringFromCameraFs.current = true;
        setLayoutId(layoutBeforeCameraFs.current);
        setPage(pageBeforeCameraFs.current);
      }
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, []);

  useEffect(() => {
    if (!layoutMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!layoutMenuRef.current?.contains(event.target as Node)) {
        setLayoutMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setLayoutMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [layoutMenuOpen]);

  const enterFullscreen = async () => {
    const node = mainRef.current;
    if (!node || document.fullscreenElement === node) return;
    try {
      await node.requestFullscreen();
    } catch {
      // Fullscreen can be blocked by the browser; keep UI usable.
    }
  };

  const toggleFullscreen = async () => {
    const node = mainRef.current;
    if (!node) return;
    try {
      if (document.fullscreenElement === node) await document.exitFullscreen();
      else {
        cameraFullscreen.current = false;
        await node.requestFullscreen();
      }
    } catch {
      // Fullscreen can be blocked by the browser; keep UI usable.
    }
  };

  const openCameraFullscreen = (cameraId: string) => {
    setSelectedCameraId(cameraId);
    setShowMap(false);
    const cameraIndex = filteredCameras.findIndex((camera) => camera.id === cameraId);
    pageBeforeCameraFs.current = page;
    if (layoutId !== "1") {
      layoutBeforeCameraFs.current = layoutId;
      setLayoutId("1");
      if (cameraIndex >= 0) setPage(cameraIndex);
    } else if (cameraIndex >= 0) {
      setPage(cameraIndex);
    }
    cameraFullscreen.current = true;
    void enterFullscreen();
  };

  const goToPage = (next: number) => {
    setPage(Math.max(0, Math.min(totalPages - 1, next)));
  };

  useEffect(() => {
    timelineViewRef.current = { zoom: timelineZoom, start: timelineViewStart };
  }, [timelineZoom, timelineViewStart]);

  useEffect(() => {
    timelineManualViewRef.current = false;
  }, [isLive]);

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
    const cameraId = selectedCamera.id;
    const markParams = new URLSearchParams({
      camera_id: cameraId,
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
      })
      .catch(() => {
        setDvrRange(null);
      });
  }, [canArchive, selectedCamera?.id]);

  useEffect(() => {
    if (!dvrRange || !selectedCamera) return;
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
  }, [dvrRange, selectedCamera?.id]);

  useEffect(() => {
    if (isLive || !canArchive || !selectedCamera) {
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
      })
      .catch(() => setSegments([]))
      .finally(() => setSegmentsReady(true));
  }, [isLive, canArchive, selectedCamera?.id, rangeStart, rangeEnd]);

  useEffect(() => {
    if (isLive || !segmentsReady || !selectedCamera) return;
    const key = `${selectedCamera.id}:${rangeStart}:${rangeEnd}:${segments.length}`;
    if (seekedArchiveFor.current === key) return;
    seekedArchiveFor.current = key;
    const next = progressForAvailableSegment(progress, rangeStart, rangeEnd, segments);
    if (next != null) setProgress(next);
  }, [isLive, segmentsReady, selectedCamera?.id, rangeStart, rangeEnd, segments, progress]);

  useEffect(() => {
    if (!isPlaying || isLive || !segmentsReady) return;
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
  }, [isPlaying, isLive, segmentsReady, activeSegment, segments]);

  useEffect(() => {
    if (isLive) return;
    setProgress((value) => clamp(value, rangeStart, rangeEnd));
  }, [rangeStart, rangeEnd, isLive]);

  const focusTimelineOn = (target: number, anchor = 0.82) => {
    const span = 1 / timelineViewRef.current.zoom;
    const safeAnchor = clamp(anchor, 0.05, 0.95);
    setTimelineViewStart(clampViewStart(target - span * safeAnchor, span));
  };

  useEffect(() => {
    if (timelineZoomingRef.current) return;
    if (stripPanRef.current || timelineDragRef.current || timelineManualViewRef.current) return;
    const { zoom, start } = timelineViewRef.current;
    const span = 1 / zoom;
    if (isLive) {
      const now = nowTimelineProgress();
      const livePos = (now - start) / span;
      if (livePos < 0.08 || livePos > 0.92) {
        setTimelineViewStart(clampViewStart(now - span * 0.82, span));
      }
      return;
    }
    if (progress < start) {
      setTimelineViewStart(clampViewStart(progress, span));
      return;
    }
    if (progress > start + span) {
      setTimelineViewStart(clampViewStart(progress - span, span));
    }
  }, [progress, isLive, timelineZoom, zoomEpoch]);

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
    setIsLive(false);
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
      setIsLive(false);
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
      setIsLive(false);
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
    setIsLive(false);
    setProgress(rangeStart);
    setIsPlaying(canArchive);
  };

  const stepTimeline = (direction: -1 | 1) => {
    const { start, end } = rangeRef.current;
    setIsLive(false);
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
    setIsLive(false);
    setProgress((value) => {
      if (value < start || value >= end - 1e-6) return start;
      return clamp(value, start, end);
    });
    setIsPlaying(true);
  };

  const goLive = () => {
    const now = nowTimelineProgress();
    timelineManualViewRef.current = false;
    setIsPlaying(false);
    setIsLive(true);
    setProgress(now);
    focusTimelineOn(now, 0.82);
    setSnapshotTick(Date.now());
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

  const onFeed = useCallback((id: string, status: CameraStatus) => {
    setFeedStatus((current) => (current[id] === status ? current : { ...current, [id]: status }));
  }, []);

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

  return (
    <main className="dash dash--monitor">
      <DashChrome kicker={manageOpen ? "Управление" : "Мониторинг"} title={manageOpen ? "Камеры" : "Все камеры"} />

      {manageOpen ? (
        <CamerasManage cameras={cameras} onClose={() => setManageOpen(false)} onChanged={load} />
      ) : (
      <section className="dashBody">
        <aside className="dashSidebar">
          <div className="dashSideHead">
            <div>
              <div className="dashSideEyebrow">Навигация</div>
              <div className="dashSideLabel">Объекты</div>
            </div>
            <div className="dashSideCount">{String(assets.length).padStart(2, "0")}</div>
          </div>

          <div className="dashSideSummary">
            <div className="dashSideStat dashSideStat--online">
              <span className="dashSideStatLabel">online</span>
              <strong className="dashSideStatValue">{onlineCount}</strong>
            </div>
            <div className={`dashSideStat dashSideStat--alarm${alarmCount === 0 ? " is-idle" : ""}`}>
              <span className="dashSideStatLabel">alarm</span>
              <strong className="dashSideStatValue">{alarmCount}</strong>
            </div>
            <div className="dashSideStat dashSideStat--offline">
              <span className="dashSideStatLabel">off</span>
              <strong className="dashSideStatValue">{offlineCount}</strong>
            </div>
          </div>

          <ul className="assetList">
            {assets.map((asset, index) => {
              const active = asset.id === selectedAssetId;
              const expanded = asset.id === expandedAssetId;
              const alarms = asset.cameraIds.filter((id) => {
                const camera = cameraById(id);
                return camera ? statusOf(camera) === "alarm" : false;
              }).length;
              const online = asset.cameraIds.filter((id) => {
                const camera = cameraById(id);
                return camera ? statusOf(camera) === "online" : false;
              }).length;
              return (
                <li key={asset.id} className={`assetGroup${expanded ? " is-open" : ""}${active ? " is-active" : ""}`}>
                  <button
                    type="button"
                    className={`assetItem${active ? " is-active" : ""}${expanded ? " is-expanded" : ""}`}
                    aria-expanded={expanded}
                    onClick={() => {
                      if (expanded) {
                        setExpandedAssetId(null);
                        return;
                      }
                      setSelectedAssetId(asset.id);
                      setExpandedAssetId(asset.id);
                      setSelectedCameraId(null);
                    }}
                  >
                    <span className="assetIndex">{String(index + 1).padStart(2, "0")}</span>
                    <span className="assetItemMain">
                      <span className="assetName">{asset.name}</span>
                      <span className="assetMeta">
                        {asset.cameraIds.length} кам. · {online} online · {asset.kind === "site" ? "объект" : "зона"}
                      </span>
                    </span>
                    <span className="assetItemEnd">
                      {alarms > 0 && (
                        <span className="assetAlarm" title={`Alarm: ${alarms}`}>
                          <i aria-hidden />
                          <em>{String(alarms).padStart(2, "0")}</em>
                        </span>
                      )}
                      <span className={`assetChevron${expanded ? " is-open" : ""}`} aria-hidden />
                    </span>
                  </button>
                  {expanded && (
                    <ul className="assetCameras">
                      {asset.cameraIds.map((id) => {
                        const camera = cameraById(id);
                        if (!camera) return null;
                        const status = statusOf(camera);
                        return (
                          <li key={id}>
                            <button
                              type="button"
                              className={`assetCamera${selectedCameraId === id ? " is-active" : ""}`}
                              onClick={() => openCameraFullscreen(id)}
                            >
                              <span className={`assetCamStatus ${statusClass(status)}`} />
                              <span className="assetCamText">
                                <MarqueeName className="assetCamName" text={camera.name} />
                                <span className="assetCamCode">{cameraCode(camera)}</span>
                              </span>
                              <span className={`assetCamBadge ${statusClass(status)}`}>{statusLabel[status]}</span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>

          <div className="assetAdd">
            {addingAsset ? (
              <form
                className="assetAddForm"
                onSubmit={(event) => {
                  event.preventDefault();
                  setAssetDraftError("");
                  const name = assetDraftName.trim();
                  if (!name) {
                    setAssetDraftError("Укажите название");
                    return;
                  }
                  const next = [
                    ...presets.filter((preset) => preset.name !== name),
                    { name, ids: filteredCameras.map((camera) => camera.id) },
                  ];
                  setPresets(next);
                  localStorage.setItem(PRESET_KEY, JSON.stringify(next));
                  setAssetDraftName("");
                  setAddingAsset(false);
                  setSelectedAssetId(`preset-${name}`);
                  setExpandedAssetId(`preset-${name}`);
                  setSelectedCameraId(null);
                }}
              >
                <input
                  className="assetAddInput"
                  value={assetDraftName}
                  onChange={(event) => setAssetDraftName(event.target.value)}
                  placeholder="Название объекта"
                  autoFocus
                  spellCheck={false}
                />
                {assetDraftError ? <div className="assetAddError">{assetDraftError}</div> : null}
                <div className="assetAddActions">
                  <button
                    type="button"
                    className="assetAddCancel"
                    onClick={() => {
                      setAddingAsset(false);
                      setAssetDraftName("");
                      setAssetDraftError("");
                    }}
                  >
                    Отмена
                  </button>
                  <button type="submit" className="assetAddSubmit">
                    Добавить
                  </button>
                </div>
              </form>
            ) : (
              <button
                type="button"
                className="assetAddBtn"
                aria-label="Добавить объект"
                onClick={() => {
                  setAddingAsset(true);
                  setAssetDraftError("");
                }}
              >
                <span aria-hidden>+</span>
                Добавить объект
              </button>
            )}
            {can("camera.control") ? (
              <button
                type="button"
                className="assetAddBtn"
                style={{ marginTop: 8 }}
                onClick={() => setManageOpen(true)}
              >
                <span aria-hidden>+</span>
                Добавить камеру
              </button>
            ) : null}
          </div>
        </aside>

        <section
          ref={mainRef}
          className={`dashMain${isFullscreen ? " is-fullscreen" : ""}${timelineOpen ? "" : " is-timeline-collapsed"}`}
        >
          <div className="dashToolbar">
            <div className="dashToolbarLeft">
              <div className="dashSideLabel">{selectedAsset?.name ?? "Камеры"}</div>
              <div className="dashStats">
                <span>
                  <i className="dashStatus dashStatus--online" />
                  {onlineCount}
                </span>
                <span>
                  <i className={`dashStatus dashStatus--alarm${alarmCount === 0 ? " is-idle" : ""}`} />
                  {alarmCount}
                </span>
                <span>
                  <i className="dashStatus dashStatus--offline" />
                  {offlineCount}
                </span>
              </div>
            </div>
            <div className="dashToolbarRight">
              <label className="dashSearch">
                <span>Поиск</span>
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Камера, код, зона"
                  spellCheck={false}
                />
              </label>
              <div className="dashPager" role="navigation" aria-label="Страницы камер">
                <button
                  type="button"
                  className="dashPagerArrow"
                  aria-label="Предыдущая страница"
                  disabled={safePage <= 0}
                  onClick={() => goToPage(safePage - 1)}
                >
                  <svg viewBox="0 0 24 24" aria-hidden>
                    <path d="M14.5 5.5 8 12l6.5 6.5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" />
                  </svg>
                </button>
                <div className="dashPagerPages">
                  {pagerItems.map((item, index) =>
                    item === "gap" ? (
                      <span key={`gap-${index}`} className="dashPagerGap" aria-hidden>
                        …
                      </span>
                    ) : (
                      <button
                        key={item}
                        type="button"
                        className={safePage === item ? "is-active" : undefined}
                        aria-label={`Страница ${item + 1}`}
                        aria-current={safePage === item ? "page" : undefined}
                        onClick={() => goToPage(item)}
                      >
                        {item + 1}
                      </button>
                    ),
                  )}
                </div>
                <button
                  type="button"
                  className="dashPagerArrow"
                  aria-label="Следующая страница"
                  disabled={safePage >= totalPages - 1}
                  onClick={() => goToPage(safePage + 1)}
                >
                  <svg viewBox="0 0 24 24" aria-hidden>
                    <path d="M9.5 5.5 16 12l-6.5 6.5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" />
                  </svg>
                </button>
              </div>
              <div className={`dashLayoutSelect${layoutMenuOpen ? " is-open" : ""}`} ref={layoutMenuRef}>
                <button
                  type="button"
                  className="dashLayoutTrigger"
                  aria-haspopup="listbox"
                  aria-expanded={layoutMenuOpen}
                  onClick={() => setLayoutMenuOpen((open) => !open)}
                >
                  <GridLayoutIcon cols={layout.cols} rows={layout.rows} />
                  <span>{layout.label}</span>
                  <span className="dashLayoutCaret" aria-hidden />
                </button>
                {layoutMenuOpen && (
                  <ul className="dashLayoutMenu" role="listbox" aria-label="Сетка камер">
                    {GRID_LAYOUTS.map((item) => (
                      <li key={item.id} role="option" aria-selected={layoutId === item.id}>
                        <button
                          type="button"
                          className={layoutId === item.id ? "is-active" : undefined}
                          onClick={() => {
                            setLayoutId(item.id);
                            setLayoutMenuOpen(false);
                          }}
                        >
                          <GridLayoutIcon cols={item.cols} rows={item.rows} />
                          <span>{item.label}</span>
                          <span className="dashLayoutCount">{item.cols * item.rows}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="dashViewToggle" role="group" aria-label="Вид камер">
                <button
                  type="button"
                  className={!showMap ? "is-active" : undefined}
                  aria-pressed={!showMap}
                  onClick={() => setShowMap(false)}
                >
                  Сетка
                </button>
                <button
                  type="button"
                  className={showMap ? "is-active" : undefined}
                  aria-pressed={showMap}
                  onClick={() => setShowMap(true)}
                >
                  Карта
                </button>
              </div>
              <button
                className={`dashFullscreen${isFullscreen ? " is-active" : ""}`}
                type="button"
                onClick={() => void toggleFullscreen()}
                aria-pressed={isFullscreen}
                aria-label={isFullscreen ? "Выйти из полного экрана" : "Открыть сетку на весь экран"}
                title={isFullscreen ? "Выйти из полного экрана" : "Открыть сетку на весь экран"}
              >
                {isFullscreen ? (
                  <svg viewBox="0 0 24 24" aria-hidden>
                    <path
                      d="M9 9H4M9 9V4M15 9h5M15 9V4M9 15H4M9 15v5M15 15h5M15 15v5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.7"
                      strokeLinecap="square"
                    />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" aria-hidden>
                    <path
                      d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.7"
                      strokeLinecap="square"
                      strokeLinejoin="miter"
                    />
                  </svg>
                )}
              </button>
            </div>
          </div>

          {showMap ? (
            <div className="dashMapPane">
              <CameraMap cameras={filteredCameras} onSelect={openCameraFullscreen} />
            </div>
          ) : (
            <div className="cameraGridHost">
            <div
              className={`cameraGrid${layout.id === "1" ? " is-single" : ""}`}
              style={{
                gridTemplateColumns: `repeat(${layout.cols}, minmax(0, 1fr))`,
                gridTemplateRows: `repeat(${layout.rows}, minmax(0, 1fr))`,
              }}
            >
              {error ? <div className="cameraEmpty">{error}</div> : null}
              {!error && !listReady && cameras.length === 0 ? <div className="cameraEmpty">Загрузка камер…</div> : null}
              {!error && listReady && filteredCameras.length === 0 ? <div className="cameraEmpty">Нет камер по фильтру</div> : null}
              {!error && filteredCameras.length > 0
                ? Array.from({ length: capacity }, (_, index) => {
                    const camera = visibleCameras[index];
                    if (!camera) {
                      return <div key={`empty-${layout.id}-${index}`} className="cameraSlot cameraSlot--empty" />;
                    }
                    const status = statusOf(camera);
                    const isSelected = selectedCamera?.id === camera.id;
                    const tileLive = isLive || !isSelected;
                    return (
                      <button
                        key={camera.id}
                        type="button"
                        className={`cameraHit${selectedCameraId === camera.id ? " is-active" : ""}`}
                        onClick={() => openCameraFullscreen(camera.id)}
                      >
                        <CameraTile
                          camera={camera}
                          status={status}
                          live={tileLive}
                          future={!tileLive && playhead > nowProgress}
                          snapshotTick={snapshotTick}
                          liveSrc={tileLive ? liveGridFrames[camera.id] : undefined}
                          archive={
                            !tileLive
                              ? {
                                  segment: activeSegment,
                                  playing: isPlaying,
                                  speed,
                                  seekSec,
                                  onTime: onArchiveTime,
                                }
                              : null
                          }
                          onFeed={onFeed}
                        />
                      </button>
                    );
                  })
                : null}
            </div>
            </div>
          )}

          <TimelineDock
            open={timelineOpen}
            onToggle={() => {
              setTimelineOpen((open) => {
                const next = !open;
                writeTimelineOpen("cameras", next);
                return next;
              });
            }}
          >
          <div className={`dashTimeline${isLive ? " is-live" : ""}${inFuture ? " is-future" : ""}`}>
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
                  className={`dashTimelineThumb${isLive ? " is-live" : ""}${scrubbing ? " is-scrubbing" : ""}`}
                  style={{ left: `${clamp(thumbInView, 0, 1) * 100}%` }}
                  data-timeline-handle={isLive ? undefined : "scrub"}
                  aria-label={isLive ? "Текущий момент Live" : "Ползунок воспроизведения"}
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
              <span className="dashTimelineMode">{isLive ? "Live" : "Архив"}</span>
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
                <button
                  type="button"
                  className={`dashTimelineLive${isLive ? " is-active" : ""}`}
                  onClick={goLive}
                >
                  <i className="dashTimelineLiveDot" aria-hidden />
                  Live
                </button>
              </div>
            </div>
          </div>
          </TimelineDock>
        </section>
      </section>
      )}
    </main>
  );
}
