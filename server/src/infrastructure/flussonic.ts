import { config } from "./config.js";
import type { Camera } from "../domain/camera.js";

export function flussonicEnabled(): boolean {
  return Boolean(config.FLUSSONIC_BASE_URL) && !config.isVercel;
}

export function streamNameForCamera(cam: Camera): string {
  return (cam.flussonic_stream || cam.id || "").trim();
}

function withToken(url: string): string {
  if (!config.FLUSSONIC_TOKEN) return url;
  return `${url}${url.includes("?") ? "&" : "?"}token=${encodeURIComponent(config.FLUSSONIC_TOKEN)}`;
}

export function liveHlsUrl(stream: string): string {
  return withToken(`${config.FLUSSONIC_BASE_URL}/${encodeURIComponent(stream)}/index.m3u8`);
}

export function archiveHlsUrl(stream: string, fromTs: number, durationSec: number): string {
  return withToken(`${config.FLUSSONIC_BASE_URL}/${encodeURIComponent(stream)}/archive-${fromTs}-${Math.max(1, durationSec)}.m3u8`);
}

export function archiveMp4Url(stream: string, fromTs: number, durationSec: number): string {
  return withToken(`${config.FLUSSONIC_BASE_URL}/${encodeURIComponent(stream)}/archive-${fromTs}-${Math.max(1, durationSec)}.mp4`);
}

export function proxyMediaUrl(stream: string, fromTs: number, durationSec: number, download = false): string {
  const params = new URLSearchParams({
    stream,
    from: String(fromTs),
    duration: String(Math.max(1, durationSec)),
    ext: "mp4",
  });
  if (download) params.set("download", "1");
  return `/archive/api/flussonic/media?${params.toString()}`;
}

export function embedDvrUrl(stream: string): string {
  return withToken(`${config.FLUSSONIC_BASE_URL}/${encodeURIComponent(stream)}/embed.html?dvr=true`);
}

export async function probeLiveStream(stream: string): Promise<boolean> {
  if (!flussonicEnabled() || !stream) return false;
  try {
    const res = await fetch(liveHlsUrl(stream), {
      headers: { Accept: "application/vnd.apple.mpegurl, application/x-mpegURL, */*" },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return false;
    const text = await res.text();
    return text.includes("#EXTM3U");
  } catch {
    return false;
  }
}

export async function fetchRecordingRange(stream: string): Promise<{ from: number; to: number } | null> {
  const urls = [
    `${config.FLUSSONIC_BASE_URL}/${encodeURIComponent(stream)}/recording_status.json`,
    `${config.FLUSSONIC_BASE_URL}/recording_status.json`,
  ];
  for (const url of urls) {
    try {
      const res = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(5000) });
      if (!res.ok) continue;
      const data = (await res.json()) as Record<string, unknown>;
      const block = (stream in data ? data[stream] : data) as Record<string, unknown>;
      if (!block || typeof block !== "object") continue;
      const fr = Number(block.from);
      const to = Number(block.to);
      if (fr > 0 && to >= fr) return { from: fr, to };
    } catch {
      // try next
    }
  }
  return null;
}

export function buildPlayback(opts: {
  stream: string;
  fromTs: number;
  toTs: number;
  chunkSec?: number;
  dvrRange?: { from: number; to: number } | null;
}) {
  let start = Math.trunc(opts.fromTs);
  let end = Math.trunc(opts.toTs);
  if (end < start) [start, end] = [end, start];
  if (opts.dvrRange) {
    start = Math.max(start, opts.dvrRange.from);
    end = Math.min(end, opts.dvrRange.to);
  }
  const empty = {
    provider: "flussonic" as const,
    stream: opts.stream,
    from: start,
    to: end,
    duration_sec: 0,
    hls_url: "",
    mp4_url: "",
    embed_url: embedDvrUrl(opts.stream),
    live_hls_url: liveHlsUrl(opts.stream),
    chunks: [] as Record<string, unknown>[],
  };
  if (end <= start) return empty;
  const maxChunks = 2000;
  let chunk = Math.max(30, opts.chunkSec || config.FLUSSONIC_CHUNK_SECONDS);
  if (end - start > maxChunks * chunk) chunk = Math.ceil((end - start) / maxChunks);
  const duration = end - start;
  const chunks: Record<string, unknown>[] = [];
  let cur = start;
  while (cur < end) {
    const dur = Math.min(chunk, end - cur);
    const proxied = proxyMediaUrl(opts.stream, cur, dur);
    chunks.push({
      id: `fs-${opts.stream}-${cur}-${dur}`,
      camera_id: opts.stream,
      started_at: cur,
      ended_at: cur + dur,
      duration_sec: dur,
      size_bytes: null,
      provider: "flussonic",
      hls_url: archiveHlsUrl(opts.stream, cur, dur),
      mp4_url: proxied,
      mp4_direct_url: archiveMp4Url(opts.stream, cur, dur),
      url: proxied,
    });
    cur += dur;
  }
  chunks.reverse();
  const newest = chunks[0] as Record<string, unknown> | undefined;
  return {
    provider: "flussonic",
    stream: opts.stream,
    from: start,
    to: end,
    duration_sec: duration,
    hls_url: newest?.hls_url || archiveHlsUrl(opts.stream, start, Math.min(duration, chunk)),
    mp4_url: newest?.mp4_url || proxyMediaUrl(opts.stream, start, Math.min(duration, chunk)),
    embed_url: embedDvrUrl(opts.stream),
    live_hls_url: liveHlsUrl(opts.stream),
    chunks,
  };
}

export function publicFlussonicStatus() {
  return {
    enabled: flussonicEnabled(),
    base_url: flussonicEnabled() ? config.FLUSSONIC_BASE_URL : null,
    token_configured: Boolean(config.FLUSSONIC_TOKEN),
    chunk_seconds: config.FLUSSONIC_CHUNK_SECONDS,
    playback_mode: config.ARCHIVE_PLAYBACK,
  };
}
