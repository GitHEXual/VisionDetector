import { useEffect, useRef, type RefObject } from "react";
import {
  clamp,
  clampViewStart,
  nextTimelineZoomFromWheel,
} from "./cameraTimeline";

type TimelineView = { zoom: number; start: number };

export function useTimelineWheelZoom(
  trackRef: RefObject<HTMLDivElement | null>,
  stripRef: RefObject<HTMLDivElement | null>,
  viewRef: RefObject<TimelineView>,
  setZoom: (zoom: number) => void,
  setStart: (start: number) => void,
  zoomingRef?: RefObject<boolean>,
  onSettled?: () => void,
) {
  const settledRef = useRef(onSettled);
  settledRef.current = onSettled;

  useEffect(() => {
    let frame = 0;
    let alive = true;
    let currentZoom = viewRef.current.zoom;
    let currentStart = viewRef.current.start;
    let targetZoom = currentZoom;
    let targetStart = currentStart;
    let focus = 0;
    let ratio = 0.5;
    let lastWheelAt = 0;
    let gain = 1;

    const setZooming = (value: boolean) => {
      if (zoomingRef) zoomingRef.current = value;
    };

    const apply = (zoom: number, start: number) => {
      currentZoom = zoom;
      currentStart = start;
      viewRef.current = { zoom, start };
      setZoom(zoom);
      setStart(start);
    };

    const tick = () => {
      if (!alive) return;
      const nextZoom = currentZoom * (targetZoom / currentZoom) ** 0.32;
      const done = Math.abs(Math.log(targetZoom / Math.max(nextZoom, 1e-9))) < 0.0012;
      const zoom = done ? targetZoom : nextZoom;
      const span = 1 / zoom;
      const start = done ? targetStart : clampViewStart(focus - ratio * span, span);
      apply(zoom, start);
      if (done) {
        frame = 0;
        setZooming(false);
        settledRef.current?.();
        return;
      }
      frame = requestAnimationFrame(tick);
    };

    const zoomAtClientX = (node: HTMLElement, clientX: number, event: WheelEvent) => {
      const rect = node.getBoundingClientRect();
      if (rect.width <= 0) return;

      if (!frame) {
        currentZoom = viewRef.current.zoom;
        currentStart = viewRef.current.start;
        targetZoom = currentZoom;
        targetStart = currentStart;
      }

      const now = performance.now();
      gain = now - lastWheelAt < 170 ? Math.min(gain + 0.08, 1.7) : 1;
      lastWheelAt = now;

      const span = 1 / targetZoom;
      ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
      focus = targetStart + ratio * span;
      targetZoom = nextTimelineZoomFromWheel(targetZoom, event.deltaY, event.deltaMode, gain);
      const nextSpan = 1 / targetZoom;
      targetStart = clampViewStart(focus - ratio * nextSpan, nextSpan);
      setZooming(true);
      if (!frame) frame = requestAnimationFrame(tick);
    };

    const track = trackRef.current;
    const strip = stripRef.current;
    const onTrackWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (!track) return;
      const scale = track.querySelector(".dashTimelineTrackScale");
      zoomAtClientX(scale instanceof HTMLElement ? scale : track, event.clientX, event);
    };
    const onStripWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (!strip) return;
      const scale = strip.querySelector(".dashTimelineStripTrack");
      zoomAtClientX(scale instanceof HTMLElement ? scale : strip, event.clientX, event);
    };

    track?.addEventListener("wheel", onTrackWheel, { passive: false });
    strip?.addEventListener("wheel", onStripWheel, { passive: false });
    return () => {
      alive = false;
      setZooming(false);
      if (frame) cancelAnimationFrame(frame);
      track?.removeEventListener("wheel", onTrackWheel);
      strip?.removeEventListener("wheel", onStripWheel);
    };
  }, [setStart, setZoom, stripRef, trackRef, viewRef, zoomingRef]);
}
