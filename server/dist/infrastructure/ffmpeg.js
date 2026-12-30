import { spawn, spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import path from "node:path";
const MAX_WIDTH = 960;
const MAX_STREAM_FPS = 8;
function ffmpegWorks(bin) {
    try {
        if (bin !== "ffmpeg") {
            if (!existsSync(bin))
                return false;
            if (statSync(bin).size < 1024)
                return false;
        }
        return spawnSync(bin, ["-version"], { encoding: "utf8", timeout: 4000 }).status === 0;
    }
    catch {
        return false;
    }
}
function whichFfmpeg() {
    const fromEnv = (process.env.FFMPEG_PATH || "").trim();
    if (fromEnv && ffmpegWorks(fromEnv))
        return fromEnv;
    const probe = spawnSync(process.platform === "win32" ? "where" : "which", ["ffmpeg"], { encoding: "utf8" });
    if (probe.status === 0) {
        const line = probe.stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
        if (line && ffmpegWorks(line))
            return line;
    }
    if (ffmpegWorks("ffmpeg"))
        return "ffmpeg";
    if (process.platform === "win32") {
        const local = process.env.LOCALAPPDATA || "";
        const candidates = [
            local ? path.join(local, "Microsoft", "WinGet", "Links", "ffmpeg.exe") : "",
            "C:\\ffmpeg\\bin\\ffmpeg.exe",
            "C:\\Program Files\\ffmpeg\\bin\\ffmpeg.exe",
            "C:\\Program Files (x86)\\ScreenREC\\ffmpeg\\ffmpeg.exe",
        ];
        for (const candidate of candidates) {
            if (candidate && ffmpegWorks(candidate))
                return candidate;
        }
    }
    return null;
}
export const ffmpegPath = whichFfmpeg();
function isTestPattern(rtspUrl) {
    try {
        const u = new URL(rtspUrl);
        return (u.protocol === "rtsp:" || u.protocol === "rtsps:") && u.hostname === "testpattern";
    }
    catch {
        return false;
    }
}
export function stopFfmpeg(child) {
    if (!child.pid)
        return;
    try {
        child.kill("SIGKILL");
    }
    catch {
        // ignore
    }
    try {
        if (process.platform === "win32") {
            spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
        }
    }
    catch {
        try {
            child.kill();
        }
        catch {
            // ignore
        }
    }
}
function runFfmpeg(args, timeoutMs) {
    if (!ffmpegPath)
        return Promise.resolve(null);
    return new Promise((resolve) => {
        const child = spawn(ffmpegPath, args, { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
        const chunks = [];
        let settled = false;
        const finish = (value) => {
            if (settled)
                return;
            settled = true;
            clearTimeout(timer);
            resolve(value);
        };
        const timer = setTimeout(() => {
            stopFfmpeg(child);
            finish(null);
        }, timeoutMs);
        child.stdout?.on("data", (chunk) => chunks.push(chunk));
        child.on("error", () => finish(null));
        child.on("close", (code) => {
            if (code !== 0 || !chunks.length) {
                finish(null);
                return;
            }
            finish(Buffer.concat(chunks));
        });
    });
}
async function testPatternJpeg(label) {
    void label;
    if (!ffmpegPath)
        return FALLBACK_JPEG;
    const jpeg = await runFfmpeg([
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "testsrc=size=640x480:rate=1",
        "-frames:v",
        "1",
        "-f",
        "image2",
        "-vcodec",
        "mjpeg",
        "pipe:1",
    ], 8000);
    return jpeg?.length ? jpeg : FALLBACK_JPEG;
}
const FALLBACK_JPEG = Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==", "base64");
async function fetchHttpPreview(url) {
    try {
        const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
        if (!res.ok)
            return null;
        const buf = Buffer.from(await res.arrayBuffer());
        return buf.length ? buf : null;
    }
    catch {
        return null;
    }
}
async function readFrameFfmpeg(rtspUrl, transport) {
    const data = await runFfmpeg([
        "-hide_banner",
        "-loglevel",
        "error",
        "-rtsp_transport",
        transport,
        "-stimeout",
        "5000000",
        "-i",
        rtspUrl,
        "-vf",
        `scale=${MAX_WIDTH}:-1`,
        "-vframes",
        "1",
        "-f",
        "image2",
        "-vcodec",
        "mjpeg",
        "-q:v",
        "10",
        "pipe:1",
    ], 9000);
    if (!data?.length)
        return null;
    const start = data.indexOf(Buffer.from([0xff, 0xd8]));
    const end = data.indexOf(Buffer.from([0xff, 0xd9]), start);
    if (start >= 0 && end > start)
        return data.subarray(start, end + 2);
    return null;
}
const MAX_SNAPSHOT_CAPTURES = 3;
let activeCaptures = 0;
const captureWaiters = [];
const inflightCaptures = new Map();
async function withCaptureSlot(work) {
    if (activeCaptures >= MAX_SNAPSHOT_CAPTURES) {
        await new Promise((resolve) => captureWaiters.push(resolve));
    }
    activeCaptures += 1;
    try {
        return await work();
    }
    finally {
        activeCaptures -= 1;
        captureWaiters.shift()?.();
    }
}
async function captureSnapshotUncached(cam) {
    if (cam.preview_url) {
        const preview = await fetchHttpPreview(cam.preview_url);
        if (preview)
            return preview;
    }
    const rtsp = (cam.rtsp_url || "").trim();
    if (!rtsp)
        return null;
    if (isTestPattern(rtsp))
        return testPatternJpeg(cam.name);
    return readFrameFfmpeg(rtsp, "tcp");
}
export async function captureSnapshot(cam) {
    const pending = inflightCaptures.get(cam.id);
    if (pending)
        return pending;
    const job = withCaptureSlot(() => captureSnapshotUncached(cam)).finally(() => {
        inflightCaptures.delete(cam.id);
    });
    inflightCaptures.set(cam.id, job);
    return job;
}
export function ffmpegStreamCommand(rtspUrl, width = 960) {
    return [
        "-hide_banner",
        "-loglevel",
        "error",
        "-rtsp_transport",
        "tcp",
        "-stimeout",
        "5000000",
        "-i",
        rtspUrl,
        "-an",
        "-vf",
        `fps=${MAX_STREAM_FPS},scale=${width}:-1`,
        "-f",
        "image2pipe",
        "-vcodec",
        "mjpeg",
        "-q:v",
        "8",
        "-",
    ];
}
export function spawnMjpeg(rtspUrl) {
    if (!ffmpegPath)
        throw new Error("ffmpeg not found");
    if (isTestPattern(rtspUrl)) {
        return spawn(ffmpegPath, ["-hide_banner", "-loglevel", "error", "-re", "-f", "lavfi", "-i", "testsrc=size=640x480:rate=8", "-f", "image2pipe", "-vcodec", "mjpeg", "-q:v", "8", "-"], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    }
    return spawn(ffmpegPath, ffmpegStreamCommand(rtspUrl), { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
}
export async function* jpegFrames(stdout) {
    let buf = Buffer.alloc(0);
    for await (const chunk of stdout) {
        buf = Buffer.concat([buf, chunk]);
        while (true) {
            const start = buf.indexOf(Buffer.from([0xff, 0xd8]));
            if (start < 0) {
                if (buf.length > 2_000_000)
                    buf = buf.subarray(buf.length - 500_000);
                break;
            }
            if (start > 0)
                buf = buf.subarray(start);
            const end = buf.indexOf(Buffer.from([0xff, 0xd9]), 2);
            if (end < 0) {
                if (buf.length > 6_000_000)
                    buf = buf.subarray(2);
                break;
            }
            const jpeg = buf.subarray(0, end + 2);
            buf = buf.subarray(end + 2);
            if (jpeg.length > 200)
                yield jpeg;
        }
    }
}
const probes = new Map();
let cacheStarted = false;
const SNAPSHOT_PROBE_CONCURRENCY = 2;
const SNAPSHOT_FRESH_MS = 20000;
export function getCachedSnapshot(camId) {
    return probes.get(camId)?.jpeg;
}
export function putCachedSnapshot(camId, jpeg) {
    probes.set(camId, { jpeg, online: true, checkedAt: Date.now() });
}
export function markCameraOnline(camId) {
    const prev = probes.get(camId);
    probes.set(camId, { jpeg: prev?.jpeg, online: true, checkedAt: Date.now() });
}
export function markCameraOffline(camId) {
    const prev = probes.get(camId);
    probes.set(camId, { jpeg: prev?.jpeg, online: false, checkedAt: Date.now() });
}
export function dropCachedSnapshot(camId) {
    probes.delete(camId);
}
export function cameraProbeOnline(camId) {
    const probe = probes.get(camId);
    if (!probe)
        return null;
    return probe.online;
}
export function snapshotIsFresh(camId, maxAgeMs = SNAPSHOT_FRESH_MS) {
    const probe = probes.get(camId);
    return Boolean(probe?.online && probe.jpeg && Date.now() - probe.checkedAt < maxAgeMs);
}
async function mapPool(items, limit, worker) {
    let index = 0;
    const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (index < items.length) {
            const current = items[index];
            index += 1;
            await worker(current);
        }
    });
    await Promise.all(runners);
}
export function startSnapshotCache(list, skip) {
    if (cacheStarted)
        return;
    cacheStarted = true;
    let busy = false;
    const tick = async () => {
        if (busy)
            return;
        busy = true;
        try {
            await mapPool(list(), SNAPSHOT_PROBE_CONCURRENCY, async (cam) => {
                if (skip?.(cam.id) || snapshotIsFresh(cam.id))
                    return;
                try {
                    const jpeg = await captureSnapshot(cam);
                    if (jpeg)
                        putCachedSnapshot(cam.id, jpeg);
                    else if (!skip?.(cam.id) && !snapshotIsFresh(cam.id))
                        markCameraOffline(cam.id);
                }
                catch (err) {
                    if (!skip?.(cam.id) && !snapshotIsFresh(cam.id))
                        markCameraOffline(cam.id);
                    console.warn("Cache refresh error", cam.id, err);
                }
            });
        }
        finally {
            busy = false;
        }
    };
    void tick();
    setInterval(() => void tick(), 8000);
}
//# sourceMappingURL=ffmpeg.js.map