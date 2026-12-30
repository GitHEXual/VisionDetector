import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { config } from "./config.js";
import type { Camera } from "../domain/camera.js";

const FILE = path.join(config.DATA_DIR, "archive_recording.json");
let cache: Record<string, boolean> | null = null;

function load(): Record<string, boolean> {
  if (cache) return cache;
  const data: Record<string, boolean> = {};
  if (existsSync(FILE)) {
    try {
      const raw = JSON.parse(readFileSync(FILE, "utf8")) as unknown;
      if (raw && typeof raw === "object") {
        for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
          if (k) data[k] = Boolean(v);
        }
      }
    } catch {
      // ignore
    }
  }
  cache = data;
  return data;
}

function save(data: Record<string, boolean>): void {
  try {
    mkdirSync(path.dirname(FILE), { recursive: true });
    writeFileSync(FILE, JSON.stringify(data, null, 2), "utf8");
  } catch {
    // ignore
  }
}

export function setRecordingEnabled(cameraId: string, enabled: boolean): void {
  const data = load();
  if (enabled) data[cameraId] = true;
  else delete data[cameraId];
  cache = data;
  save(data);
}

export function applyRecordingFlags(cameras: Camera[]): Camera[] {
  const flags = load();
  if (!Object.keys(flags).length) return cameras;
  for (const cam of cameras) {
    if (cam.id in flags) cam.recording_enabled = Boolean(flags[cam.id]);
  }
  return cameras;
}
