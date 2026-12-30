import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, renameSync, statSync, unlinkSync } from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import * as layout from "./paths.js";
const SCHEMA = `
CREATE TABLE IF NOT EXISTS segments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  camera_id TEXT NOT NULL,
  started_at REAL NOT NULL,
  ended_at REAL NOT NULL,
  path TEXT NOT NULL UNIQUE,
  rel_path TEXT,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  created_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_segments_cam_time ON segments (camera_id, started_at, ended_at);
CREATE INDEX IF NOT EXISTS idx_segments_ended ON segments (ended_at);
`;
function iso(ts) {
    return new Date(ts * 1000).toISOString();
}
export function segmentPublic(seg) {
    return {
        id: seg.id,
        camera_id: seg.camera_id,
        started_at: seg.started_at,
        ended_at: seg.ended_at,
        started_at_iso: iso(seg.started_at),
        ended_at_iso: iso(seg.ended_at),
        duration_sec: Math.max(0, seg.ended_at - seg.started_at),
        size_bytes: seg.size_bytes,
        rel_path: seg.rel_path,
        url: `/archive/api/segment/${seg.id}`,
    };
}
function rowToSegment(row) {
    return {
        id: Number(row.id),
        camera_id: String(row.camera_id),
        started_at: Number(row.started_at),
        ended_at: Number(row.ended_at),
        path: String(row.path),
        size_bytes: Number(row.size_bytes || 0),
        created_at: Number(row.created_at),
        rel_path: row.rel_path ? String(row.rel_path) : null,
    };
}
export class ArchiveStore {
    dbPath;
    archiveDir;
    db = null;
    ensured = false;
    constructor(dbPath = config.ARCHIVE_DB_PATH, archiveDir = config.ARCHIVE_DIR) {
        this.dbPath = dbPath;
        this.archiveDir = archiveDir;
    }
    ensure() {
        if (this.ensured)
            return;
        mkdirSync(this.archiveDir, { recursive: true });
        mkdirSync(layout.camerasRoot(this.archiveDir), { recursive: true });
        mkdirSync(path.dirname(this.dbPath), { recursive: true });
        this.db = new DatabaseSync(this.dbPath);
        this.db.exec("PRAGMA journal_mode=WAL");
        this.db.exec(SCHEMA);
        this.ensured = true;
    }
    conn() {
        this.ensure();
        return this.db;
    }
    writingDir(cameraId) {
        return layout.writingDir(this.archiveDir, cameraId);
    }
    writingPattern(cameraId) {
        return layout.writingPattern(this.archiveDir, cameraId);
    }
    cameraDir(cameraId) {
        return layout.cameraDir(this.archiveDir, cameraId);
    }
    resolveSegmentFile(seg) {
        if (seg.rel_path) {
            try {
                const p = layout.fromRelPath(this.archiveDir, seg.rel_path);
                if (existsSync(p))
                    return p;
            }
            catch {
                // fall through
            }
        }
        if (existsSync(seg.path)) {
            try {
                layout.toRelPath(this.archiveDir, seg.path);
                return seg.path;
            }
            catch {
                return null;
            }
        }
        return null;
    }
    hasPath(filePath) {
        const abs = path.resolve(filePath);
        let rel = null;
        try {
            rel = layout.toRelPath(this.archiveDir, filePath);
        }
        catch {
            rel = null;
        }
        const db = this.conn();
        const row = db.prepare("SELECT 1 FROM segments WHERE path = ? LIMIT 1").get(abs);
        if (row)
            return true;
        if (rel)
            return Boolean(db.prepare("SELECT 1 FROM segments WHERE rel_path = ? LIMIT 1").get(rel));
        return false;
    }
    insertSegment(input) {
        const resolved = path.resolve(input.path);
        let rel = input.relPath ?? null;
        if (rel == null) {
            try {
                rel = layout.toRelPath(this.archiveDir, resolved);
            }
            catch {
                rel = null;
            }
        }
        try {
            const result = this.conn()
                .prepare(`INSERT INTO segments (camera_id, started_at, ended_at, path, rel_path, size_bytes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`)
                .run(input.cameraId, input.startedAt, input.endedAt, resolved, rel, input.sizeBytes, Date.now() / 1000);
            const row = this.conn().prepare("SELECT * FROM segments WHERE id = ?").get(Number(result.lastInsertRowid));
            return row ? rowToSegment(row) : null;
        }
        catch {
            return null;
        }
    }
    finalizeSegment(cameraId, src) {
        if (!existsSync(src) || this.hasPath(src))
            return null;
        let size = 0;
        try {
            size = statSync(src).size;
        }
        catch {
            return null;
        }
        if (size < config.ARCHIVE_MIN_SEGMENT_BYTES) {
            try {
                unlinkSync(src);
            }
            catch {
                // ignore
            }
            return null;
        }
        const parsed = layout.parseSegmentStart(src);
        let startedAt = parsed ? parsed.getTime() / 1000 : statSync(src).mtimeMs / 1000 - config.ARCHIVE_SEGMENT_SECONDS;
        let endedAt = statSync(src).mtimeMs / 1000;
        if (endedAt < startedAt)
            endedAt = startedAt + config.ARCHIVE_SEGMENT_SECONDS;
        let dest = layout.finalPathFor(this.archiveDir, cameraId, startedAt);
        if (path.resolve(src) !== path.resolve(dest)) {
            try {
                mkdirSync(path.dirname(dest), { recursive: true });
                if (existsSync(dest))
                    dest = layout.finalPathFor(this.archiveDir, cameraId, startedAt, true);
                renameSync(src, dest);
            }
            catch (err) {
                console.warn("finalize move failed", err);
                return null;
            }
        }
        try {
            size = statSync(dest).size;
        }
        catch {
            return null;
        }
        return this.insertSegment({
            cameraId,
            path: dest,
            startedAt,
            endedAt,
            sizeBytes: size,
        });
    }
    getSegment(id) {
        const row = this.conn().prepare("SELECT * FROM segments WHERE id = ?").get(id);
        return row ? rowToSegment(row) : null;
    }
    listSegments(opts) {
        const limit = Math.max(1, Math.min(opts.limit ?? 500, 2000));
        const clauses = [];
        const args = [];
        if (opts.cameraId) {
            clauses.push("camera_id = ?");
            args.push(opts.cameraId);
        }
        if (opts.fromTs != null) {
            clauses.push("ended_at >= ?");
            args.push(opts.fromTs);
        }
        if (opts.toTs != null) {
            clauses.push("started_at <= ?");
            args.push(opts.toTs);
        }
        const where = clauses.length ? ` WHERE ${clauses.join(" AND ")}` : "";
        const rows = this.conn()
            .prepare(`SELECT * FROM segments${where} ORDER BY started_at DESC LIMIT ?`)
            .all(...args, limit);
        return rows.map(rowToSegment);
    }
    deleteSegmentRow(row) {
        const candidates = [String(row.path)];
        if (row.rel_path) {
            try {
                candidates.push(layout.fromRelPath(this.archiveDir, String(row.rel_path)));
            }
            catch {
                // ignore
            }
        }
        let removed = false;
        for (const p of candidates) {
            try {
                if (existsSync(p)) {
                    unlinkSync(p);
                    layout.pruneEmptyDirs(path.dirname(p), layout.camerasRoot(this.archiveDir));
                    removed = true;
                    break;
                }
            }
            catch {
                // ignore
            }
        }
        this.conn().prepare("DELETE FROM segments WHERE id = ?").run(Number(row.id));
        return removed;
    }
    purgeOlderThan(retentionDays = config.ARCHIVE_RETENTION_DAYS) {
        const cutoff = Date.now() / 1000 - retentionDays * 86400;
        const rows = this.conn().prepare("SELECT * FROM segments WHERE ended_at < ? ORDER BY ended_at ASC").all(cutoff);
        let removedFiles = 0;
        for (const row of rows)
            if (this.deleteSegmentRow(row))
                removedFiles += 1;
        return { removed_rows: rows.length, removed_files: removedFiles, cutoff, reason: "retention" };
    }
    purgeToQuota(maxBytes = config.ARCHIVE_MAX_BYTES) {
        if (maxBytes <= 0)
            return { removed_rows: 0, removed_files: 0, reason: "quota_disabled" };
        const sum = this.conn().prepare("SELECT COALESCE(SUM(size_bytes), 0) AS b FROM segments").get();
        let total = Number(sum?.b || 0);
        if (total <= maxBytes) {
            return { removed_rows: 0, removed_files: 0, bytes_before: total, bytes_after: total, reason: "within_quota" };
        }
        const victims = this.conn().prepare("SELECT * FROM segments ORDER BY started_at ASC, id ASC").all();
        let removedRows = 0;
        let removedFiles = 0;
        for (const v of victims) {
            if (total <= maxBytes)
                break;
            const size = Number(v.size_bytes || 0);
            if (this.deleteSegmentRow(v))
                removedFiles += 1;
            removedRows += 1;
            total = Math.max(0, total - size);
        }
        return { removed_rows: removedRows, removed_files: removedFiles, bytes_after: total, max_bytes: maxBytes, reason: "quota" };
    }
    diskStats() {
        const row = this.conn().prepare("SELECT COUNT(*) AS n, COALESCE(SUM(size_bytes), 0) AS b FROM segments").get();
        return { segments: Number(row?.n || 0), bytes: Number(row?.b || 0), archive_dir: this.archiveDir };
    }
    maintenance() {
        return { retention: this.purgeOlderThan(), quota: this.purgeToQuota() };
    }
}
let singleton = null;
export function getArchiveStore() {
    if (!singleton)
        singleton = new ArchiveStore();
    return singleton;
}
//# sourceMappingURL=store.js.map