import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { ffmpegPath } from "../ffmpeg.js";
import { ensureLoaded, listCameras } from "../cameraStore.js";
import { getArchiveStore } from "./store.js";
import { writeRecorderStatus } from "./status.js";
import * as layout from "./paths.js";
export class ArchiveRecorder {
    store;
    procs = new Map();
    stop = false;
    lastPurge = 0;
    errors = new Map();
    constructor(store = getArchiveStore()) {
        this.store = store;
    }
    requestStop() {
        this.stop = true;
    }
    async runForever(intervalMs = 5000) {
        this.store.ensure();
        console.info("Archive recorder started", this.store.archiveDir);
        if (!ffmpegPath)
            console.error("ffmpeg not found in PATH — recorder idle");
        while (!this.stop) {
            try {
                this.reconcile();
                this.scanSegments();
                this.maybeMaintenance();
                this.heartbeat();
            }
            catch (err) {
                console.error("recorder loop error", err);
            }
            await new Promise((r) => setTimeout(r, intervalMs));
        }
        this.stopAll();
        writeRecorderStatus({
            running: false,
            reason: "stopped",
            recording_cameras: [],
            pid: process.pid,
            ffmpeg_ok: Boolean(ffmpegPath),
        });
    }
    reconcile() {
        ensureLoaded();
        const wanted = new Map();
        for (const cam of listCameras()) {
            if (!cam.recording_enabled)
                continue;
            const rtsp = (cam.rtsp_url || "").trim();
            if (!rtsp) {
                this.errors.set(cam.id, "no_rtsp_url");
                continue;
            }
            wanted.set(cam.id, rtsp);
        }
        for (const camId of [...this.procs.keys()]) {
            const proc = this.procs.get(camId);
            if (!wanted.has(camId) || wanted.get(camId) !== proc.rtspUrl)
                this.stopCamera(camId);
        }
        const now = Date.now() / 1000;
        for (const [camId, rtsp] of wanted) {
            const existing = this.procs.get(camId);
            if (existing && existing.process.exitCode == null && !existing.process.killed) {
                this.errors.delete(camId);
                continue;
            }
            if (existing && now < existing.backoffUntil)
                continue;
            this.startCamera(camId, rtsp, existing);
        }
    }
    startCamera(camId, rtsp, prev) {
        if (!ffmpegPath) {
            this.errors.set(camId, "ffmpeg_missing");
            return;
        }
        const wdir = this.store.writingDir(camId);
        mkdirSync(wdir, { recursive: true });
        const pattern = this.store.writingPattern(camId);
        const child = spawn(ffmpegPath, [
            "-hide_banner",
            "-loglevel",
            "warning",
            "-rtsp_transport",
            "tcp",
            "-i",
            rtsp,
            "-an",
            "-c",
            "copy",
            "-f",
            "segment",
            "-segment_time",
            String(config.ARCHIVE_SEGMENT_SECONDS),
            "-reset_timestamps",
            "1",
            "-strftime",
            "1",
            pattern,
        ], { stdio: ["ignore", "ignore", "pipe"] });
        const restarts = prev ? prev.restarts + 1 : 0;
        const backoff = Math.min(60, 2 ** Math.min(restarts, 5));
        this.procs.set(camId, {
            cameraId: camId,
            rtspUrl: rtsp,
            process: child,
            writingDir: wdir,
            restarts,
            lastExit: null,
            backoffUntil: restarts ? Date.now() / 1000 + backoff : 0,
            pending: prev?.pending || new Map(),
        });
        this.errors.delete(camId);
    }
    stopCamera(camId) {
        const proc = this.procs.get(camId);
        if (!proc)
            return;
        this.procs.delete(camId);
        try {
            proc.process.kill();
        }
        catch {
            // ignore
        }
    }
    stopAll() {
        for (const camId of [...this.procs.keys()])
            this.stopCamera(camId);
    }
    scanSegments() {
        const now = Date.now() / 1000;
        ensureLoaded();
        const camIds = new Set([...listCameras().map((c) => c.id), ...this.procs.keys()]);
        for (const camId of camIds) {
            try {
                layout.safeCameraId(camId);
            }
            catch {
                continue;
            }
            const state = this.procs.get(camId);
            const pending = state?.pending || new Map();
            const candidates = [];
            const wdir = this.store.writingDir(camId);
            if (existsSync(wdir)) {
                for (const name of readdirSync(wdir).filter((n) => n.endsWith(".mp4")).sort()) {
                    candidates.push(path.join(wdir, name));
                }
            }
            const camRoot = this.store.cameraDir(camId);
            if (existsSync(camRoot)) {
                for (const name of readdirSync(camRoot).filter((n) => n.endsWith(".mp4")).sort()) {
                    candidates.push(path.join(camRoot, name));
                }
            }
            let activeLast = null;
            if (state && state.process.exitCode == null && existsSync(wdir)) {
                const writing = readdirSync(wdir).filter((n) => n.endsWith(".mp4")).sort();
                if (writing.length)
                    activeLast = path.join(wdir, writing[writing.length - 1]);
            }
            for (const file of candidates) {
                let st;
                try {
                    st = statSync(file);
                }
                catch {
                    continue;
                }
                const key = path.resolve(file);
                if (this.store.hasPath(key)) {
                    pending.delete(key);
                    continue;
                }
                if (activeLast && path.resolve(file) === path.resolve(activeLast)) {
                    const prev = pending.get(key);
                    if (!(prev && prev.size === st.size && now - prev.since >= 4)) {
                        pending.set(key, { size: st.size, since: !prev || prev.size !== st.size ? now : prev.since });
                        continue;
                    }
                }
                const prev = pending.get(key);
                if (!prev || prev.size !== st.size) {
                    pending.set(key, { size: st.size, since: now });
                    continue;
                }
                if (now - prev.since < 2)
                    continue;
                this.store.finalizeSegment(camId, file);
                pending.delete(key);
            }
            if (state) {
                state.pending = pending;
                if (state.process.exitCode != null) {
                    state.lastExit = state.process.exitCode;
                    this.errors.set(camId, `ffmpeg_exit_${state.lastExit}`);
                }
            }
        }
    }
    maybeMaintenance() {
        const now = Date.now() / 1000;
        if (now - this.lastPurge < 900)
            return;
        this.lastPurge = now;
        try {
            this.store.maintenance();
        }
        catch (err) {
            console.error("archive maintenance failed", err);
        }
    }
    heartbeat() {
        const recording = [...this.procs.values()].map((proc) => ({
            camera_id: proc.cameraId,
            pid: proc.process.pid,
            alive: proc.process.exitCode == null,
            restarts: proc.restarts,
            last_exit: proc.lastExit,
            writing_dir: proc.writingDir,
        }));
        writeRecorderStatus({
            running: true,
            reason: ffmpegPath ? "ok" : "ffmpeg_missing",
            recording_cameras: recording,
            errors: Object.fromEntries(this.errors),
            pid: process.pid,
            ffmpeg_ok: Boolean(ffmpegPath),
            segment_seconds: config.ARCHIVE_SEGMENT_SECONDS,
            retention_days: config.ARCHIVE_RETENTION_DAYS,
            max_bytes: config.ARCHIVE_MAX_BYTES || null,
            disk: this.store.diskStats(),
        });
    }
}
//# sourceMappingURL=recorder.js.map