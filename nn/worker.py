"""Watch online cameras, run R3D-18, and store emergency events."""

from __future__ import annotations

import json
import os
import sqlite3
import time
from datetime import datetime, timezone
from pathlib import Path

from r3d18_runtime import (
    LABEL_RU,
    build_highlight,
    classify,
    frames_from_rtsp,
    load_model,
    windows_from_frames,
)

ROOT = Path(__file__).resolve().parents[1]
DATA = Path(os.environ.get("TURNPIKE_DATA_DIR") or (ROOT / "data"))
NN_DIR = DATA / "nn"
WATCH_PATH = NN_DIR / "watch.json"
STATUS_PATH = NN_DIR / "status.json"
DB_PATH = NN_DIR / "events.sqlite"
WEIGHTS = Path(os.environ.get("R3D18_WEIGHTS") or (ROOT / "r3d18.pt"))
THRESHOLD = float(os.environ.get("R3D18_THRESHOLD") or "0.55")
COOLDOWN_SEC = float(os.environ.get("R3D18_COOLDOWN_SEC") or "75")
SCAN_PAUSE_SEC = float(os.environ.get("R3D18_SCAN_PAUSE_SEC") or "1.5")


def utc_now() -> float:
    return datetime.now(timezone.utc).timestamp()


def connect() -> sqlite3.Connection:
    NN_DIR.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(DB_PATH)
    db.execute("PRAGMA journal_mode=WAL")
    db.execute(
        """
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
        """
    )
    columns = {row[1] for row in db.execute("PRAGMA table_info(events)")}
    if "boxes_json" not in columns:
        db.execute("ALTER TABLE events ADD COLUMN boxes_json TEXT")
    db.commit()
    return db


def write_status(payload: dict) -> None:
    NN_DIR.mkdir(parents=True, exist_ok=True)
    tmp = STATUS_PATH.with_suffix(".tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(STATUS_PATH)


def read_watch() -> list[dict]:
    if not WATCH_PATH.is_file():
        return []
    try:
        data = json.loads(WATCH_PATH.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return []
    return data if isinstance(data, list) else []


def describe(camera_name: str, label: str, confidence: float, started_at: float, ended_at: float) -> str:
    start = datetime.fromtimestamp(started_at).strftime("%d.%m.%y %H:%M:%S")
    end = datetime.fromtimestamp(ended_at).strftime("%H:%M:%S")
    return (
        f"{LABEL_RU[label]} на камере «{camera_name}». "
        f"Фрагмент {start}–{end}, уверенность {confidence * 100:.1f}%."
    )


def recently_seen(db: sqlite3.Connection, camera_id: str, label: str, now: float) -> bool:
    row = db.execute(
        "SELECT created_at FROM events WHERE camera_id=? AND label=? ORDER BY id DESC LIMIT 1",
        (camera_id, label),
    ).fetchone()
    return bool(row and now - float(row[0]) < COOLDOWN_SEC)


def save_event(db: sqlite3.Connection, camera: dict, result: dict, started_at: float, ended_at: float, media: dict) -> int:
    now = utc_now()
    cur = db.execute(
        """
        INSERT INTO events (
          camera_id, camera_name, protect_id, label, description, started_at, ended_at,
          confidence, scores, clip_rel, overlay_rel, preview_rel, overlay_preview_rel, boxes_json, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Новое', ?)
        """,
        (
            camera["id"],
            camera.get("name") or camera["id"],
            camera.get("protect_id"),
            result["prediction"],
            describe(camera.get("name") or camera["id"], result["prediction"], result["confidence"], started_at, ended_at),
            started_at,
            ended_at,
            result["confidence"],
            json.dumps(result["scores"], ensure_ascii=False),
            media.get("clip_rel"),
            media.get("overlay_rel"),
            media.get("preview_rel"),
            media.get("overlay_preview_rel"),
            media.get("boxes_json"),
            now,
        ),
    )
    db.commit()
    return int(cur.lastrowid)


def scan_camera(model, device, db: sqlite3.Connection, camera: dict) -> dict:
    rtsp = str(camera.get("rtsp_url") or "").strip()
    if not rtsp:
        return {"camera_id": camera.get("id"), "ok": False, "error": "no rtsp"}
    captured_at = time.time()
    frames = list(frames_from_rtsp(rtsp, 4.2))
    if len(frames) < 16:
        return {"camera_id": camera["id"], "ok": False, "error": f"frames={len(frames)}"}
    last = None
    last_window = None
    last_clip = None
    chosen = None
    chosen_window = None
    chosen_clip = None
    for start_s, end_s, window, clip in windows_from_frames(frames):
        last = classify(model, clip, device)
        last_window = window
        last_clip = clip
        last["start_s"] = start_s
        last["end_s"] = end_s
        emergency = last["prediction"] != "normal" and last["confidence"] >= THRESHOLD
        if emergency and (chosen is None or last["confidence"] > chosen["confidence"]):
            chosen = dict(last)
            chosen_window = window
            chosen_clip = clip
    if not last or last_window is None or last_clip is None:
        return {"camera_id": camera["id"], "ok": False, "error": "no window"}
    if chosen is not None:
        last = chosen
        last_window = chosen_window
        last_clip = chosen_clip
    ended_at = captured_at - max(0.0, (len(frames) / 16.0) - float(last.get("end_s") or 4))
    started_at = ended_at - max(0.5, float(last.get("end_s") or 4) - float(last.get("start_s") or 0))
    event_id = None
    if last["prediction"] != "normal" and last["confidence"] >= THRESHOLD:
        now = utc_now()
        if not recently_seen(db, camera["id"], last["prediction"], now):
            media_dir = NN_DIR / "clips" / f"{camera['id']}_{int(now)}"
            media = build_highlight(model, last_window, last_clip, device, last["prediction"], media_dir)
            rel = {
                "clip_rel": str(Path(media["clip"]).relative_to(NN_DIR)).replace("\\", "/"),
                "overlay_rel": str(Path(media["overlay"]).relative_to(NN_DIR)).replace("\\", "/"),
                "preview_rel": str(Path(media["preview"]).relative_to(NN_DIR)).replace("\\", "/"),
                "overlay_preview_rel": str(Path(media["overlay_preview"]).relative_to(NN_DIR)).replace("\\", "/"),
                "boxes_json": json.dumps(media.get("boxes") or {}, ensure_ascii=False),
            }
            event_id = save_event(db, camera, last, started_at, ended_at, rel)
    return {
        "camera_id": camera["id"],
        "ok": True,
        "prediction": last["prediction"],
        "confidence": last["confidence"],
        "event_id": event_id,
    }


def main() -> None:
    db = connect()
    model, device = load_model(WEIGHTS)
    write_status(
        {
            "alive": True,
            "ready": True,
            "device": str(device),
            "weights": str(WEIGHTS),
            "classes": list(LABEL_RU),
            "updated_at": utc_now(),
            "last_scan": None,
        }
    )
    while True:
        cameras = read_watch()
        scans = []
        for camera in cameras:
            try:
                scans.append(scan_camera(model, device, db, camera))
            except Exception as exc:  # noqa: BLE001
                scans.append({"camera_id": camera.get("id"), "ok": False, "error": str(exc)})
            write_status(
                {
                    "alive": True,
                    "ready": True,
                    "device": str(device),
                    "weights": str(WEIGHTS),
                    "watching": [item.get("id") for item in cameras],
                    "updated_at": utc_now(),
                    "last_scan": scans[-1] if scans else None,
                    "scans": scans[-12:],
                }
            )
            time.sleep(SCAN_PAUSE_SEC)
        if not cameras:
            time.sleep(3)
        write_status(
            {
                "alive": True,
                "ready": True,
                "device": str(device),
                "weights": str(WEIGHTS),
                "watching": [item.get("id") for item in cameras],
                "updated_at": utc_now(),
                "last_scan": scans[-1] if scans else None,
                "scans": scans[-12:],
            }
        )


if __name__ == "__main__":
    main()
