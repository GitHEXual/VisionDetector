import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { normalizeCamera, publicView } from "../domain/camera.js";
import { camerasSeedPath, config } from "./config.js";
import { applyRecordingFlags, setRecordingEnabled } from "./recordingFlags.js";
const CAMERAS_FILE = path.join(config.DATA_DIR, "cameras.json");
let cameras = [];
let loaded = false;
let fileMtime = null;
function parseList(raw) {
    try {
        const data = JSON.parse(raw);
        if (!Array.isArray(data))
            return [];
        const result = [];
        data.forEach((item, i) => {
            const cam = normalizeCamera(item, i);
            if (cam)
                result.push(cam);
        });
        return result;
    }
    catch {
        return [];
    }
}
function seedFromEnv() {
    const seed = camerasSeedPath();
    if (seed && existsSync(seed)) {
        try {
            return parseList(readFileSync(seed, "utf8"));
        }
        catch {
            // fall through
        }
    }
    const raw = process.env.CAMERAS_JSON || "";
    if (raw)
        return parseList(raw);
    if (config.LOCAL_AUTH_ONLY) {
        return [
            { id: "demo_gate", name: "Демо — въезд", rtsp_url: "rtsp://testpattern/gate", recording_enabled: false, lat: 54.71955, lng: 20.5082, heading: 90, fov: 70, range_m: 28, protect_id: 1 },
            { id: "demo_yard", name: "Демо — двор", rtsp_url: "rtsp://testpattern/yard", recording_enabled: false, lat: 54.7197, lng: 20.5085, heading: 180, fov: 70, range_m: 28, protect_id: 1 },
            { id: "demo_park", name: "Демо — парковка", rtsp_url: "rtsp://testpattern/park", recording_enabled: false, lat: 54.7194, lng: 20.5079, heading: 0, fov: 80, range_m: 30, protect_id: 1 },
        ];
    }
    return parseList(config.DEV_CAMERAS_JSON);
}
function saveUnlocked(list) {
    try {
        mkdirSync(path.dirname(CAMERAS_FILE), { recursive: true });
        writeFileSync(CAMERAS_FILE, JSON.stringify(list, null, 2), "utf8");
        try {
            fileMtime = statSync(CAMERAS_FILE).mtimeMs;
        }
        catch {
            fileMtime = null;
        }
        return true;
    }
    catch {
        return false;
    }
}
function fileMtimeNow() {
    try {
        if (existsSync(CAMERAS_FILE))
            return statSync(CAMERAS_FILE).mtimeMs;
    }
    catch {
        return null;
    }
    return null;
}
function loadUnlocked() {
    const mtime = fileMtimeNow();
    if (existsSync(CAMERAS_FILE)) {
        try {
            cameras = parseList(readFileSync(CAMERAS_FILE, "utf8"));
            fileMtime = mtime;
        }
        catch {
            cameras = seedFromEnv();
            fileMtime = mtime;
        }
    }
    else {
        cameras = seedFromEnv();
        fileMtime = null;
        if (cameras.length && config.LOCAL_AUTH_ONLY)
            saveUnlocked(cameras);
    }
    loaded = true;
}
export function ensureLoaded() {
    if (!loaded) {
        loadUnlocked();
        return;
    }
    const mtime = fileMtimeNow();
    if (mtime != null && (fileMtime == null || mtime !== fileMtime))
        loadUnlocked();
}
export function listCameras() {
    ensureLoaded();
    return applyRecordingFlags(cameras.map((c) => ({ ...c })));
}
export function getCamera(camId) {
    ensureLoaded();
    const found = cameras.find((c) => c.id === camId);
    if (!found)
        return null;
    return applyRecordingFlags([{ ...found }])[0];
}
export function upsertCamera(payload, create) {
    ensureLoaded();
    const cid = payload.id;
    if (typeof cid !== "string" || !cid.trim())
        throw new Error("Нужен id камеры");
    const idx = cameras.findIndex((c) => c.id === cid);
    if (create) {
        if (idx >= 0)
            throw new Error(`Камера с id=${cid} уже существует`);
    }
    else if (idx < 0) {
        throw Object.assign(new Error("Камера не найдена"), { code: "NOT_FOUND" });
    }
    const prev = idx >= 0 ? cameras[idx] : undefined;
    const merged = create ? { ...payload } : { ...prev, ...payload };
    if (!create && prev) {
        for (const key of ["rtsp_url", "preview_url", "mjpeg_url"]) {
            if (key in payload && !String(payload[key] || "").trim())
                merged[key] = prev[key];
        }
        if ("recording_enabled" in payload)
            merged.recording_enabled = payload.recording_enabled;
    }
    const cam = normalizeCamera(merged, cid);
    if (!cam)
        throw new Error("Некорректные данные камеры");
    if (create)
        cameras.push(cam);
    else
        cameras[idx] = cam;
    if (!saveUnlocked(cameras))
        throw new Error("Не удалось сохранить cameras.json");
    if ("recording_enabled" in payload)
        setRecordingEnabled(cam.id, Boolean(cam.recording_enabled));
    return { ...cam };
}
export function deleteCamera(camId) {
    ensureLoaded();
    const before = cameras.length;
    cameras = cameras.filter((c) => c.id !== camId);
    if (cameras.length === before)
        return false;
    if (!saveUnlocked(cameras))
        throw new Error("Не удалось сохранить cameras.json");
    return true;
}
export function replaceCameras(next, persist = false) {
    cameras = [...next];
    loaded = true;
    if (persist && !saveUnlocked(cameras))
        throw new Error("Не удалось сохранить cameras.json");
}
export { publicView };
//# sourceMappingURL=cameraStore.js.map