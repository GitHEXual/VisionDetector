import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { config } from "./config.js";
const SESSIONS_FILE = path.join(config.DATA_DIR, "sessions.json");
const sessions = new Map();
function now() {
    return Date.now() / 1000;
}
function loadFromDisk() {
    if (!existsSync(SESSIONS_FILE))
        return;
    try {
        const raw = JSON.parse(readFileSync(SESSIONS_FILE, "utf8"));
        if (!raw || typeof raw !== "object")
            return;
        for (const [sid, payload] of Object.entries(raw)) {
            if (payload && typeof payload === "object")
                sessions.set(sid, payload);
        }
    }
    catch {
        // ignore corrupt store
    }
}
function saveToDisk() {
    try {
        mkdirSync(path.dirname(SESSIONS_FILE), { recursive: true });
        writeFileSync(SESSIONS_FILE, JSON.stringify(Object.fromEntries(sessions), null, 2), "utf8");
    }
    catch {
        // best-effort
    }
}
function cleanupExpired(save = true) {
    const t = now();
    let removed = 0;
    for (const [sid, sess] of sessions) {
        if (sess.expiresAt <= t) {
            sessions.delete(sid);
            removed += 1;
        }
    }
    if (removed && save)
        saveToDisk();
}
export class JsonSessionRepository {
    initialize() {
        loadFromDisk();
        cleanupExpired(false);
    }
    create(input) {
        const t = now();
        const ttl = input.ttlSeconds ?? 3600 * 24;
        const sess = {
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
    get(sessionId) {
        if (!sessionId)
            return null;
        const sess = sessions.get(sessionId);
        if (!sess)
            return null;
        if (sess.expiresAt <= now()) {
            sessions.delete(sessionId);
            saveToDisk();
            return null;
        }
        return sess;
    }
    delete(sessionId) {
        if (!sessionId)
            return;
        if (sessions.delete(sessionId))
            saveToDisk();
    }
    updateAuth(sessionId, tokens) {
        const sess = sessions.get(sessionId);
        if (!sess)
            return;
        sess.tokenAccess = tokens.tokenAccess;
        sess.tokenRefresh = tokens.tokenRefresh;
        if (tokens.axiomaSession != null)
            sess.axiomaSession = tokens.axiomaSession;
        sessions.set(sessionId, sess);
        saveToDisk();
    }
}
//# sourceMappingURL=sessions.js.map