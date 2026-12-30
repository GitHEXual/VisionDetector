import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { config } from "./config.js";
const FILE = path.join(config.DATA_DIR, "archive_recording.json");
let cache = null;
function load() {
    if (cache)
        return cache;
    const data = {};
    if (existsSync(FILE)) {
        try {
            const raw = JSON.parse(readFileSync(FILE, "utf8"));
            if (raw && typeof raw === "object") {
                for (const [k, v] of Object.entries(raw)) {
                    if (k)
                        data[k] = Boolean(v);
                }
            }
        }
        catch {
            // ignore
        }
    }
    cache = data;
    return data;
}
function save(data) {
    try {
        mkdirSync(path.dirname(FILE), { recursive: true });
        writeFileSync(FILE, JSON.stringify(data, null, 2), "utf8");
    }
    catch {
        // ignore
    }
}
export function setRecordingEnabled(cameraId, enabled) {
    const data = load();
    if (enabled)
        data[cameraId] = true;
    else
        delete data[cameraId];
    cache = data;
    save(data);
}
export function applyRecordingFlags(cameras) {
    const flags = load();
    if (!Object.keys(flags).length)
        return cameras;
    for (const cam of cameras) {
        if (cam.id in flags)
            cam.recording_enabled = Boolean(flags[cam.id]);
    }
    return cameras;
}
//# sourceMappingURL=recordingFlags.js.map