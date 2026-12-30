import type { CSSProperties } from "react";

export type DetectionBox = { x: number; y: number; w: number; h: number };

type DetectionFrameProps = {
  box: DetectionBox | null;
  label: string;
  confidence?: number;
  tone?: "fire" | "fight" | "fall" | "normal";
};

const TONE_CLASS: Record<string, string> = {
  fire: "detectFrame--fire",
  fight: "detectFrame--fight",
  fall: "detectFrame--fall",
  normal: "detectFrame--normal",
};

export function DetectionFrame({ box, label, confidence, tone = "fire" }: DetectionFrameProps) {
  if (!box) return null;
  const style = {
    left: `${box.x * 100}%`,
    top: `${box.y * 100}%`,
    width: `${box.w * 100}%`,
    height: `${box.h * 100}%`,
  } as CSSProperties;
  return (
    <div className={`detectFrame ${TONE_CLASS[tone] || TONE_CLASS.fire}`} style={style} aria-hidden>
      <i className="detectCorner detectCorner--tl" />
      <i className="detectCorner detectCorner--tr" />
      <i className="detectCorner detectCorner--bl" />
      <i className="detectCorner detectCorner--br" />
      <span className="detectTag">
        {label}
        {typeof confidence === "number" ? ` · ${Math.round(confidence * 100)}%` : ""}
      </span>
    </div>
  );
}

export function boxAtTime(
  boxes: DetectionBox[] | undefined,
  fps: number,
  time: number,
  peak = 0,
): DetectionBox | null {
  if (!boxes?.length) return null;
  const index = Math.min(boxes.length - 1, Math.max(0, Math.round(time * Math.max(1, fps))));
  return boxes[index] || boxes[Math.min(peak, boxes.length - 1)] || boxes[0];
}
