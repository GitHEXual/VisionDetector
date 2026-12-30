import { existsSync, mkdirSync, readdirSync, rmdirSync } from "node:fs";
import path from "node:path";
export const WRITING_DIRNAME = "_writing";
export const CAMERAS_DIRNAME = "cameras";
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const SEG_NAME_RE = /^seg_(\d{8})_(\d{6})(?:_\d+)?\.mp4$/i;
const FINAL_NAME_RE = /^(\d{6})(?:_\d+)?\.mp4$/i;
export function safeCameraId(cameraId) {
    const cid = (cameraId || "").trim();
    if (!SAFE_ID_RE.test(cid))
        throw new Error(`invalid camera_id: ${cameraId}`);
    return cid;
}
export function camerasRoot(archiveDir) {
    return path.join(archiveDir, CAMERAS_DIRNAME);
}
export function cameraDir(archiveDir, cameraId) {
    return path.join(camerasRoot(archiveDir), safeCameraId(cameraId));
}
export function writingDir(archiveDir, cameraId) {
    return path.join(cameraDir(archiveDir, cameraId), WRITING_DIRNAME);
}
export function writingPattern(archiveDir, cameraId) {
    return path.join(writingDir(archiveDir, cameraId), "seg_%Y%m%d_%H%M%S.mp4");
}
export function parseSegmentStart(filePath) {
    const name = path.basename(filePath);
    const m = name.match(SEG_NAME_RE);
    if (m) {
        const stamp = `${m[1]}${m[2]}`;
        const y = Number(stamp.slice(0, 4));
        const mo = Number(stamp.slice(4, 6)) - 1;
        const d = Number(stamp.slice(6, 8));
        const h = Number(stamp.slice(8, 10));
        const mi = Number(stamp.slice(10, 12));
        const s = Number(stamp.slice(12, 14));
        const dt = new Date(y, mo, d, h, mi, s);
        return Number.isNaN(dt.getTime()) ? null : dt;
    }
    const m2 = name.match(FINAL_NAME_RE);
    if (!m2)
        return null;
    try {
        const day = path.dirname(filePath);
        const month = path.dirname(day);
        const year = path.dirname(month);
        const stamp = `${path.basename(year)}${path.basename(month)}${path.basename(day)}${m2[1]}`;
        const y = Number(stamp.slice(0, 4));
        const mo = Number(stamp.slice(4, 6)) - 1;
        const d = Number(stamp.slice(6, 8));
        const h = Number(stamp.slice(8, 10));
        const mi = Number(stamp.slice(10, 12));
        const s = Number(stamp.slice(12, 14));
        const dt = new Date(y, mo, d, h, mi, s);
        return Number.isNaN(dt.getTime()) ? null : dt;
    }
    catch {
        return null;
    }
}
export function finalPathFor(archiveDir, cameraId, startedAt, existOkSuffix = true) {
    const dt = new Date(startedAt * 1000);
    const base = path.join(cameraDir(archiveDir, cameraId), String(dt.getFullYear()).padStart(4, "0"), String(dt.getMonth() + 1).padStart(2, "0"), String(dt.getDate()).padStart(2, "0"));
    mkdirSync(base, { recursive: true });
    const hhmmss = `${String(dt.getHours()).padStart(2, "0")}${String(dt.getMinutes()).padStart(2, "0")}${String(dt.getSeconds()).padStart(2, "0")}`;
    const candidate = path.join(base, `${hhmmss}.mp4`);
    if (!existOkSuffix)
        return candidate;
    try {
        readdirSync(base);
    }
    catch {
        return candidate;
    }
    if (!existsSync(candidate))
        return candidate;
    for (let i = 1; i < 1000; i++) {
        const alt = path.join(base, `${hhmmss}_${i}.mp4`);
        if (!existsSync(alt))
            return alt;
    }
    throw new Error(`too many segment collisions in ${base}`);
}
export function toRelPath(archiveDir, filePath) {
    const resolved = path.resolve(filePath);
    const root = path.resolve(archiveDir);
    const rel = path.relative(root, resolved);
    if (rel.startsWith("..") || path.isAbsolute(rel))
        throw new Error("path outside archive");
    return rel.split(path.sep).join("/");
}
export function fromRelPath(archiveDir, rel) {
    const root = path.resolve(archiveDir);
    const resolved = path.resolve(root, rel);
    const check = path.relative(root, resolved);
    if (check.startsWith("..") || path.isAbsolute(check))
        throw new Error("path traversal");
    return resolved;
}
export function pruneEmptyDirs(start, stopAt) {
    let removed = 0;
    const stop = path.resolve(stopAt);
    let cur = path.resolve(start);
    while (cur !== stop && cur.startsWith(stop)) {
        try {
            const items = readdirSync(cur);
            if (items.length)
                break;
            rmdirSync(cur);
            removed += 1;
            cur = path.dirname(cur);
        }
        catch {
            break;
        }
    }
    return removed;
}
//# sourceMappingURL=paths.js.map