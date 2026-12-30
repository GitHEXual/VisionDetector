import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { config } from "../config.js";
export function writeRecorderStatus(payload) {
    const file = config.ARCHIVE_STATUS_PATH;
    try {
        mkdirSync(path.dirname(file), { recursive: true });
        const body = { ...payload, updated_at: Date.now() / 1000 };
        const tmp = `${file}.tmp`;
        writeFileSync(tmp, JSON.stringify(body, null, 2), "utf8");
        renameSync(tmp, file);
    }
    catch (err) {
        console.warn("Cannot write recorder status", err);
    }
}
export function readRecorderStatus() {
    const file = config.ARCHIVE_STATUS_PATH;
    if (!existsSync(file)) {
        return { alive: false, reason: "no_status_file", recording_cameras: [], updated_at: null };
    }
    try {
        const data = JSON.parse(readFileSync(file, "utf8"));
        const updated = data.updated_at != null ? Number(data.updated_at) : null;
        const stale = updated == null || Date.now() / 1000 - updated > config.ARCHIVE_HEARTBEAT_STALE_SEC;
        return {
            alive: !stale && Boolean(data.running ?? true),
            stale,
            reason: data.reason || (stale ? "stale" : "ok"),
            recording_cameras: Array.isArray(data.recording_cameras) ? data.recording_cameras : [],
            errors: data.errors || {},
            pid: data.pid,
            updated_at: updated,
            ffmpeg_ok: data.ffmpeg_ok,
        };
    }
    catch (err) {
        return { alive: false, reason: `bad_status_file: ${err}`, recording_cameras: [], updated_at: null };
    }
}
//# sourceMappingURL=status.js.map