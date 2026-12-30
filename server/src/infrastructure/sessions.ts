import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { SessionRecord } from "../domain/auth.js";
import type { SessionRepository } from "../application/ports.js";
import { config } from "./config.js";

const SESSIONS_FILE = path.join(config.DATA_DIR, "sessions.json");
const sessions = new Map<string, SessionRecord>();

function now(): number {
  return Date.now() / 1000;
}

function loadFromDisk(): void {
  if (!existsSync(SESSIONS_FILE)) return;
  try {
    const raw = JSON.parse(readFileSync(SESSIONS_FILE, "utf8")) as Record<string, SessionRecord>;
    if (!raw || typeof raw !== "object") return;
    for (const [sid, payload] of Object.entries(raw)) {
      if (payload && typeof payload === "object") sessions.set(sid, payload);
    }
  } catch {
    // ignore corrupt store
  }
}

function saveToDisk(): void {
  try {
    mkdirSync(path.dirname(SESSIONS_FILE), { recursive: true });
    writeFileSync(SESSIONS_FILE, JSON.stringify(Object.fromEntries(sessions), null, 2), "utf8");
  } catch {
    // best-effort
  }
}

function cleanupExpired(save = true): void {
  const t = now();
  let removed = 0;
  for (const [sid, sess] of sessions) {
    if (sess.expiresAt <= t) {
      sessions.delete(sid);
      removed += 1;
    }
  }
  if (removed && save) saveToDisk();
}

export class JsonSessionRepository implements SessionRepository {
  initialize(): void {
    loadFromDisk();
    cleanupExpired(false);
  }

  create(
    input: Omit<SessionRecord, "sessionId" | "createdAt" | "expiresAt"> & { ttlSeconds?: number },
  ): SessionRecord {
    const t = now();
    const ttl = input.ttlSeconds ?? 3600 * 24;
    const sess: SessionRecord = {
      sessionId: randomBytes(24).toString("base64url"),
      username: input.username,
      role: input.role,
      csrfToken: input.csrfToken,
      tokenAccess: input.tokenAccess,
      tokenRefresh: input.tokenRefresh,
      axiomaSession: input.axiomaSession,
      savedAtMs: input.savedAtMs,
      createdAt: t,
      expiresAt: t + ttl,
      roleId: input.roleId,
      permissions: input.permissions,
      protectIds: input.protectIds,
      unrestricted: Boolean(input.unrestricted),
    };
    sessions.set(sess.sessionId, sess);
    saveToDisk();
    return sess;
  }

  get(sessionId: string | null | undefined): SessionRecord | null {
    if (!sessionId) return null;
    const sess = sessions.get(sessionId);
    if (!sess) return null;
    if (sess.expiresAt <= now()) {
      sessions.delete(sessionId);
      saveToDisk();
      return null;
    }
    return sess;
  }

  delete(sessionId: string | null | undefined): void {
    if (!sessionId) return;
    if (sessions.delete(sessionId)) saveToDisk();
  }

  updateAuth(
    sessionId: string,
    tokens: { tokenAccess: string; tokenRefresh: string; axiomaSession?: string },
  ): void {
    const sess = sessions.get(sessionId);
    if (!sess) return;
    sess.tokenAccess = tokens.tokenAccess;
    sess.tokenRefresh = tokens.tokenRefresh;
    if (tokens.axiomaSession != null) sess.axiomaSession = tokens.axiomaSession;
    sessions.set(sessionId, sess);
    saveToDisk();
  }
}
