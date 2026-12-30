import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(here, "../../..");
function envBool(name, fallback) {
    const raw = process.env[name];
    if (raw == null)
        return fallback;
    return ["1", "true", "yes", "on"].includes(raw.trim().toLowerCase());
}
function envInt(name, fallback) {
    const n = Number(process.env[name]);
    return Number.isFinite(n) ? n : fallback;
}
function envFloat(name, fallback) {
    const n = Number(process.env[name]);
    return Number.isFinite(n) ? n : fallback;
}
export function isVercelRuntime() {
    return process.env.VERCEL === "1" || Boolean(process.env.VERCEL_ENV);
}
const dataDirEnv = process.env.TURNPIKE_DATA_DIR;
const isVercel = isVercelRuntime();
export const DATA_DIR = dataDirEnv
    ? path.resolve(dataDirEnv)
    : isVercel
        ? path.resolve("/tmp/turnpike_data")
        : path.resolve(REPO_ROOT, "data");
try {
    mkdirSync(DATA_DIR, { recursive: true });
}
catch {
    // serverless FS may be read-only
}
const localDataDir = path.resolve(DATA_DIR) === path.resolve(REPO_ROOT, "data");
export const config = {
    HOST_AUTH: process.env.HOST_AUTH || "https://apiarm.axioma24.ru/auth",
    API_BASE_URL: process.env.API_BASE_URL || "https://apiarm.axioma24.ru",
    TOKEN_CACHE_TTL_SECONDS: envInt("TOKEN_CACHE_TTL_SECONDS", 600),
    COOKIE_SECURE: envBool("COOKIE_SECURE", false),
    COOKIE_SAMESITE: (process.env.COOKIE_SAMESITE || "lax"),
    DEFAULT_SESSION_SECRET: "dev-unsafe-secret-change-me",
    SESSION_SECRET: process.env.SESSION_SECRET || "dev-unsafe-secret-change-me",
    ROOT_PATH: (() => {
        let raw = (process.env.ROOT_PATH || "").trim();
        if (raw && !raw.startsWith("/"))
            raw = `/${raw}`;
        return raw.replace(/\/$/, "");
    })(),
    DATA_DIR,
    LOCAL_AUTH_ONLY: envBool("LOCAL_AUTH_ONLY", localDataDir),
    DEV_CAMERAS_JSON: process.env.DEV_CAMERAS_JSON || "[]",
    CAMERAS_SOURCE: (process.env.CAMERAS_SOURCE || "auto").trim().toLowerCase(),
    EQUIPMENT_DEFAULT_REGION: envInt("EQUIPMENT_DEFAULT_REGION", 0),
    EQUIPMENT_DEFAULT_TYPE: envInt("EQUIPMENT_DEFAULT_TYPE", 0),
    EQUIPMENT_DEFAULT_PHONE: process.env.EQUIPMENT_DEFAULT_PHONE || "",
    EQUIPMENT_LIST_LIMIT: envInt("EQUIPMENT_LIST_LIMIT", 500),
    ACCESS_CACHE_TTL_SECONDS: envInt("ACCESS_CACHE_TTL_SECONDS", 600),
    ARCHIVE_ENABLED: envBool("ARCHIVE_ENABLED", !isVercel),
    ARCHIVE_DIR: path.resolve(process.env.ARCHIVE_DIR || path.join(DATA_DIR, "archive")),
    ARCHIVE_DB_PATH: path.resolve(process.env.ARCHIVE_DB_PATH || path.join(process.env.ARCHIVE_DIR || path.join(DATA_DIR, "archive"), "archive.sqlite")),
    ARCHIVE_RETENTION_DAYS: Math.max(1, envInt("ARCHIVE_RETENTION_DAYS", 7)),
    ARCHIVE_SEGMENT_SECONDS: Math.max(10, envInt("ARCHIVE_SEGMENT_SECONDS", 60)),
    ARCHIVE_STATUS_PATH: path.join(path.resolve(process.env.ARCHIVE_DIR || path.join(DATA_DIR, "archive")), "recorder.status.json"),
    ARCHIVE_HEARTBEAT_STALE_SEC: envInt("ARCHIVE_HEARTBEAT_STALE_SEC", 30),
    ARCHIVE_MIN_SEGMENT_BYTES: Math.max(1024, envInt("ARCHIVE_MIN_SEGMENT_BYTES", 8192)),
    ARCHIVE_MAX_BYTES: (() => {
        const gb = envFloat("ARCHIVE_MAX_GB", 0);
        return gb > 0 ? Math.round(gb * 1024 ** 3) : 0;
    })(),
    FLUSSONIC_BASE_URL: (process.env.FLUSSONIC_BASE_URL || "http://178.169.72.205").trim().replace(/\/$/, ""),
    FLUSSONIC_TOKEN: (process.env.FLUSSONIC_TOKEN || "").trim(),
    ARCHIVE_PLAYBACK: (process.env.ARCHIVE_PLAYBACK || "auto").trim().toLowerCase(),
    FLUSSONIC_CHUNK_SECONDS: Math.max(30, envInt("FLUSSONIC_CHUNK_SECONDS", 120)),
    LOGIN_RATE_WINDOW_SEC: envFloat("LOGIN_RATE_WINDOW_SEC", 900),
    LOGIN_RATE_LIMIT_MAX: envInt("LOGIN_RATE_LIMIT_MAX", 25),
    PORT: envInt("PORT", 8001),
    SESSION_TTL_MS: 24 * 60 * 60 * 1000,
    WEB_DIST: path.resolve(REPO_ROOT, "web", "dist"),
    isVercel,
};
if (config.ARCHIVE_ENABLED && !isVercel) {
    try {
        mkdirSync(config.ARCHIVE_DIR, { recursive: true });
    }
    catch {
        // ignore
    }
}
export function camerasSeedPath() {
    const file = (process.env.CAMERAS_JSON_FILE || "").trim();
    if (file)
        return file;
    const rootFile = path.join(REPO_ROOT, "cameras.json");
    if (existsSync(rootFile))
        return rootFile;
    return null;
}
//# sourceMappingURL=config.js.map