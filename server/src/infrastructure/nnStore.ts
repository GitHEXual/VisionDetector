import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { canAccessProtect, type AccessProfile } from "../domain/access.js";
import { config } from "./config.js";

export const NN_DIR = path.join(config.DATA_DIR, "nn");
const DB_PATH = path.join(NN_DIR, "events.sqlite");
const STATUS_PATH = path.join(NN_DIR, "status.json");
const WATCH_PATH = path.join(NN_DIR, "watch.json");

export type NnEvent = {
  id: number;
  camera_id: string;
  camera_name: string;
  protect_id: number | null;
  label: string;
  description: string;
  started_at: number;
  ended_at: number;
  confidence: number;
  scores: Record<string, number>;
  clip_rel: string | null;
  overlay_rel: string | null;
  preview_rel: string | null;
  overlay_preview_rel: string | null;
  boxes_json: string | null;
  status: string;
  created_at: number;
};

export type NnBox = { x: number; y: number; w: number; h: number };
export type NnBoxes = { fps: number; width: number; height: number; peak: number; boxes: NnBox[] };

function ensureDir() {
  mkdirSync(NN_DIR, { recursive: true });
}

function openDb() {
  ensureDir();
  const db = new DatabaseSync(DB_PATH);
  db.exec("PRAGMA journal_mode=WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      camera_id TEXT NOT NULL,
      camera_name TEXT NOT NULL,
      protect_id INTEGER,
      label TEXT NOT NULL,
      description TEXT NOT NULL,
      started_at REAL NOT NULL,
      ended_at REAL NOT NULL,
      confidence REAL NOT NULL,
      scores TEXT NOT NULL,
      clip_rel TEXT,
      overlay_rel TEXT,
      preview_rel TEXT,
      overlay_preview_rel TEXT,
      boxes_json TEXT,
      status TEXT NOT NULL DEFAULT 'Новое',
      created_at REAL NOT NULL
    )
  `);
  const columns = db.prepare("PRAGMA table_info(events)").all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "boxes_json")) {
    db.exec("ALTER TABLE events ADD COLUMN boxes_json TEXT");
  }
  return db;
}

function parseBoxes(raw: string | null, previewRel: string | null): NnBoxes | null {
  const fromRaw = (value: string | null) => {
    if (!value) return null;
    try {
      const data = JSON.parse(value) as NnBoxes;
      if (!data || !Array.isArray(data.boxes) || data.boxes.length === 0) return null;
      return data;
    } catch {
      return null;
    }
  };
  const parsed = fromRaw(raw);
  if (parsed) return parsed;
  if (!previewRel) return null;
  const sibling = path.join(path.dirname(previewRel), "boxes.json").replaceAll("\\", "/");
  const file = resolveNnMedia(sibling);
  if (!file) return null;
  try {
    return fromRaw(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function parseScores(raw: string): Record<string, number> {
  try {
    const data = JSON.parse(raw) as Record<string, number>;
    return data && typeof data === "object" ? data : {};
  } catch {
    return {};
  }
}

function rowToEvent(row: Record<string, unknown>): NnEvent {
  return {
    id: Number(row.id),
    camera_id: String(row.camera_id),
    camera_name: String(row.camera_name),
    protect_id: row.protect_id == null ? null : Number(row.protect_id),
    label: String(row.label),
    description: String(row.description),
    started_at: Number(row.started_at),
    ended_at: Number(row.ended_at),
    confidence: Number(row.confidence),
    scores: parseScores(String(row.scores || "{}")),
    clip_rel: row.clip_rel ? String(row.clip_rel) : null,
    overlay_rel: row.overlay_rel ? String(row.overlay_rel) : null,
    preview_rel: row.preview_rel ? String(row.preview_rel) : null,
    overlay_preview_rel: row.overlay_preview_rel ? String(row.overlay_preview_rel) : null,
    boxes_json: row.boxes_json ? String(row.boxes_json) : null,
    status: String(row.status || "Новое"),
    created_at: Number(row.created_at),
  };
}

export function writeWatchList(
  cameras: Array<{ id: string; name: string; rtsp_url?: string; protect_id?: number }>,
) {
  ensureDir();
  const payload = cameras
    .filter((camera) => (camera.rtsp_url || "").trim())
    .map((camera) => ({
      id: camera.id,
      name: camera.name,
      rtsp_url: camera.rtsp_url,
      protect_id: camera.protect_id ?? null,
    }));
  writeFileSync(WATCH_PATH, JSON.stringify(payload, null, 2), "utf8");
}

export function readNnStatus(): Record<string, unknown> {
  if (!existsSync(STATUS_PATH)) {
    return { alive: false, ready: false, reason: "worker_not_started" };
  }
  try {
    return JSON.parse(readFileSync(STATUS_PATH, "utf8")) as Record<string, unknown>;
  } catch {
    return { alive: false, ready: false, reason: "bad_status_file" };
  }
}

export function listNnEvents(profile: AccessProfile, query = ""): NnEvent[] {
  const db = openDb();
  const rows = db.prepare("SELECT * FROM events ORDER BY started_at DESC, id DESC LIMIT 500").all() as Record<
    string,
    unknown
  >[];
  db.close();
  const q = query.trim().toLowerCase();
  return rows
    .map(rowToEvent)
    .filter((event) => canAccessProtect(profile, event.protect_id))
    .filter((event) => {
      if (!q) return true;
      return `${event.camera_name} ${event.description} ${event.label} ${event.status}`.toLowerCase().includes(q);
    });
}

export function getNnEvent(id: number): NnEvent | null {
  const db = openDb();
  const row = db.prepare("SELECT * FROM events WHERE id=?").get(id) as Record<string, unknown> | undefined;
  db.close();
  return row ? rowToEvent(row) : null;
}

export function updateNnEventStatus(id: number, status: string): NnEvent | null {
  const allowed = new Set(["Новое", "Обработано", "Закрыто"]);
  if (!allowed.has(status)) return null;
  const db = openDb();
  db.prepare("UPDATE events SET status=? WHERE id=?").run(status, id);
  db.close();
  return getNnEvent(id);
}

export function resolveNnMedia(rel: string | null): string | null {
  if (!rel) return null;
  const resolved = path.resolve(NN_DIR, rel);
  if (!resolved.startsWith(path.resolve(NN_DIR))) return null;
  return existsSync(resolved) ? resolved : null;
}

export function publicNnEvent(event: NnEvent) {
  const stamp = (ts: number) => {
    const dt = new Date(ts * 1000);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${pad(dt.getDate())}.${pad(dt.getMonth() + 1)}.${String(dt.getFullYear()).slice(-2)} ${pad(dt.getHours())}:${pad(dt.getMinutes())}:${pad(dt.getSeconds())}`;
  };
  const sev = event.label === "fire" || event.label === "fight" ? 2 : event.label === "fall" ? 1 : 0;
  return {
    ...event,
    dt: stamp(event.started_at),
    fragment: `${stamp(event.started_at)} – ${stamp(event.ended_at)}`,
    sev,
    preview_url: event.preview_rel ? `/api/nn/events/${event.id}/preview` : null,
    overlay_preview_url: event.overlay_preview_rel ? `/api/nn/events/${event.id}/overlay-preview` : null,
    clip_url: event.clip_rel ? `/api/nn/events/${event.id}/clip` : null,
    overlay_url: event.overlay_rel ? `/api/nn/events/${event.id}/overlay` : null,
    boxes: parseBoxes(event.boxes_json, event.preview_rel),
  };
}
