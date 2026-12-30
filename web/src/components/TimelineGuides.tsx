import { fragmentOffscreenSide, futureViewRegion, liveViewRatio } from "../pages/cameraTimeline";

type TimelineGuidesProps = {
  viewStart: number;
  viewSpan: number;
  now: number;
  variant: "strip" | "track";
};

export function TimelineGuides({ viewStart, viewSpan, now, variant }: TimelineGuidesProps) {
  const future = futureViewRegion(viewStart, viewSpan, now);
  const live = liveViewRatio(viewStart, viewSpan, now);

  return (
    <>
      {future ? (
        <div
          className={`dashTimelineFuture is-${variant}`}
          style={{ left: `${future.left}%`, width: `${future.width}%` }}
          aria-hidden
        />
      ) : null}
      {live != null ? (
        <div
          className={`dashTimelineNow is-${variant}${live > 0.88 ? " is-end" : ""}${live < 0.12 ? " is-start" : ""}`}
          style={{ left: `${live * 100}%` }}
          aria-hidden
        >
          {variant === "track" ? <span>Live</span> : null}
        </div>
      ) : null}
    </>
  );
}

export function TimelineFragmentMark({
  rangeStart,
  rangeEnd,
  viewStart,
  viewSpan,
}: {
  rangeStart: number;
  rangeEnd: number;
  viewStart: number;
  viewSpan: number;
}) {
  const side = fragmentOffscreenSide(rangeStart, rangeEnd, viewStart, viewSpan);
  if (!side) return null;
  return (
    <span
      className={`dashTimelineFragmentDot is-${side}`}
      title={side === "left" ? "Фрагмент левее видимой шкалы" : "Фрагмент правее видимой шкалы"}
      aria-hidden
    />
  );
}
