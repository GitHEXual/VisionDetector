import { useEffect, useRef, useState } from "react";
import { appUrl } from "../api/prefix";

function concatBytes(left: Uint8Array, right: Uint8Array) {
  const next = new Uint8Array(left.length + right.length);
  next.set(left, 0);
  next.set(right, left.length);
  return next;
}

function indexOfBytes(haystack: Uint8Array, needle: Uint8Array, from = 0) {
  outer: for (let i = from; i <= haystack.length - needle.length; i += 1) {
    for (let j = 0; j < needle.length; j += 1) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

const FRAME_MARK = new TextEncoder().encode("--frame");
const HEADER_END = new TextEncoder().encode("\r\n\r\n");

async function readLiveGrid(
  response: Response,
  onFrame: (cameraId: string, jpeg: Uint8Array) => void,
  signal: AbortSignal,
) {
  const reader = response.body?.getReader();
  if (!reader) return;
  const onAbort = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener("abort", onAbort, { once: true });
  let buffer = new Uint8Array();
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value?.length) buffer = concatBytes(buffer, value);
      while (true) {
        const start = indexOfBytes(buffer, FRAME_MARK);
        if (start < 0) {
          if (buffer.length > 2_000_000) buffer = buffer.subarray(buffer.length - 64);
          break;
        }
        if (start > 0) buffer = buffer.subarray(start);
        const headerEnd = indexOfBytes(buffer, HEADER_END);
        if (headerEnd < 0) break;
        const headerText = new TextDecoder().decode(buffer.subarray(FRAME_MARK.length, headerEnd));
        const lengthMatch = headerText.match(/Content-Length:\s*(\d+)/i);
        const idMatch = headerText.match(/X-Camera-Id:\s*([^\r\n]+)/i);
        const length = lengthMatch ? Number(lengthMatch[1]) : NaN;
        const bodyStart = headerEnd + HEADER_END.length;
        if (!Number.isFinite(length) || length <= 0) {
          buffer = buffer.subarray(FRAME_MARK.length);
          continue;
        }
        if (buffer.length < bodyStart + length) break;
        const jpeg = buffer.subarray(bodyStart, bodyStart + length);
        const cameraId = idMatch?.[1]?.trim();
        if (cameraId && jpeg.length > 200) onFrame(cameraId, jpeg);
        buffer = buffer.subarray(bodyStart + length);
      }
    }
  } finally {
    signal.removeEventListener("abort", onAbort);
    try {
      await reader.cancel();
    } catch {
      // The stream is already closed after abort or navigation.
    }
  }
}

export function useLiveGridFrames(cameraIds: string[], enabled: boolean) {
  const [frames, setFrames] = useState<Record<string, string>>({});
  const objectUrlsRef = useRef(new Map<string, string>());
  const idsKey = cameraIds.join(",");

  useEffect(() => {
    const urls = objectUrlsRef.current;
    const revokeAll = () => {
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
      setFrames({});
    };

    if (!enabled || !idsKey) {
      revokeAll();
      return;
    }

    const wanted = new Set(idsKey.split(",").filter(Boolean));
    for (const [cameraId, url] of urls.entries()) {
      if (wanted.has(cameraId)) continue;
      URL.revokeObjectURL(url);
      urls.delete(cameraId);
    }
    setFrames((current) => {
      const next: Record<string, string> = {};
      for (const cameraId of wanted) {
        const url = urls.get(cameraId) ?? current[cameraId];
        if (url) next[cameraId] = url;
      }
      return next;
    });

    const abort = new AbortController();
    let retryTimer = 0;
    let stopped = false;

    const publish = (cameraId: string, jpeg: Uint8Array) => {
      if (!wanted.has(cameraId)) return;
      const previous = urls.get(cameraId);
      const copy = new Uint8Array(jpeg.byteLength);
      copy.set(jpeg);
      const next = URL.createObjectURL(new Blob([copy], { type: "image/jpeg" }));
      urls.set(cameraId, next);
      setFrames((current) => ({ ...current, [cameraId]: next }));
      if (previous) window.setTimeout(() => URL.revokeObjectURL(previous), 1500);
    };

    const connect = async () => {
      while (!stopped && !abort.signal.aborted) {
        try {
          const response = await fetch(appUrl(`/cameras/api/live-grid?ids=${idsKey.split(",").map(encodeURIComponent).join(",")}`), {
            credentials: "include",
            signal: abort.signal,
            cache: "no-store",
          });
          if (!response.ok || !response.body) throw new Error("live-grid unavailable");
          await readLiveGrid(response, publish, abort.signal);
        } catch {
          if (stopped || abort.signal.aborted) return;
        }
        await new Promise<void>((resolve) => {
          retryTimer = window.setTimeout(resolve, 1200);
        });
      }
    };

    void connect();
    return () => {
      stopped = true;
      abort.abort();
      window.clearTimeout(retryTimer);
    };
  }, [enabled, idsKey]);

  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);

  return frames;
}
