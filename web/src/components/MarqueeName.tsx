import { useEffect, useRef, useState, type CSSProperties } from "react";

type MarqueeNameProps = {
  text: string;
  className?: string;
};

export function MarqueeName({ text, className }: MarqueeNameProps) {
  const wrapRef = useRef<HTMLSpanElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const [shift, setShift] = useState(0);

  useEffect(() => {
    const wrap = wrapRef.current;
    const row = wrap?.closest(".assetCamera") ?? wrap;
    if (!wrap || !row) return;

    const measure = () => {
      const inner = textRef.current;
      if (!inner) return;
      const overflow = inner.scrollWidth - wrap.clientWidth;
      setShift(overflow > 4 ? overflow : 0);
    };
    const reset = () => setShift(0);

    row.addEventListener("mouseenter", measure);
    row.addEventListener("mouseleave", reset);
    row.addEventListener("focus", measure);
    row.addEventListener("blur", reset);
    return () => {
      row.removeEventListener("mouseenter", measure);
      row.removeEventListener("mouseleave", reset);
      row.removeEventListener("focus", measure);
      row.removeEventListener("blur", reset);
    };
  }, [text]);

  return (
    <span
      ref={wrapRef}
      className={`${className ?? ""}${shift ? " is-marquee" : ""}`}
      style={shift ? ({ ["--marquee-shift" as string]: `${shift}px` } as CSSProperties) : undefined}
    >
      <span ref={textRef} className="assetCamNameInner">
        {text}
      </span>
    </span>
  );
}
