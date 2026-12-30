import { jpegFrames, putCachedSnapshot, spawnMjpeg, stopFfmpeg } from "./ffmpeg.js";
const hub = new Map();
const MAX_LIVE_PRODUCERS = 16;
const IDLE_STOP_MS = 20000;
function startProducer(camId, rtspUrl) {
    let child;
    try {
        child = spawnMjpeg(rtspUrl);
    }
    catch {
        return null;
    }
    const entry = { listeners: new Set(), child, closed: false };
    hub.set(camId, entry);
    entry.startTimer = setTimeout(() => {
        if (entry.lastJpeg || entry.closed)
            return;
        entry.closed = true;
        stopFfmpeg(child);
        if (hub.get(camId) === entry)
            hub.delete(camId);
    }, 12000);
    void (async () => {
        try {
            if (!child.stdout)
                return;
            for await (const jpeg of jpegFrames(child.stdout)) {
                if (entry.closed)
                    break;
                if (entry.startTimer) {
                    clearTimeout(entry.startTimer);
                    entry.startTimer = undefined;
                }
                entry.lastJpeg = jpeg;
                putCachedSnapshot(camId, jpeg);
                for (const listener of entry.listeners) {
                    try {
                        listener(jpeg);
                    }
                    catch {
                        // ignore a broken subscriber
                    }
                }
            }
        }
        finally {
            entry.closed = true;
            stopFfmpeg(child);
            if (hub.get(camId) === entry)
                hub.delete(camId);
        }
    })();
    return entry;
}
export function cameraHasLiveFrame(camId) {
    const entry = hub.get(camId);
    return Boolean(entry && !entry.closed && entry.lastJpeg);
}
export function subscribeLiveMjpeg(camId, rtspUrl, listener) {
    let entry = hub.get(camId);
    if (entry?.idleTimer) {
        clearTimeout(entry.idleTimer);
        entry.idleTimer = undefined;
    }
    if (!entry || entry.closed) {
        if ([...hub.values()].filter((item) => !item.closed).length >= MAX_LIVE_PRODUCERS)
            return null;
        entry = startProducer(camId, rtspUrl) ?? undefined;
        if (!entry)
            return null;
    }
    entry.listeners.add(listener);
    if (entry.lastJpeg)
        listener(entry.lastJpeg);
    const current = entry;
    return () => {
        current.listeners.delete(listener);
        if (current.listeners.size > 0 || current.closed)
            return;
        current.idleTimer = setTimeout(() => {
            if (current.listeners.size > 0 || current.closed)
                return;
            current.closed = true;
            stopFfmpeg(current.child);
            if (hub.get(camId) === current)
                hub.delete(camId);
        }, IDLE_STOP_MS);
    };
}
//# sourceMappingURL=mjpegHub.js.map