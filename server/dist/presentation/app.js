import Fastify from "fastify";
import cookie from "@fastify/cookie";
import fastifyStatic from "@fastify/static";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { AuthenticationError } from "../domain/errors.js";
import { profileFromSession, visibleCameras, canAccessProtect, eventProtectId } from "../domain/access.js";
import { publicView } from "../domain/camera.js";
import { AuthService, LoginRateLimiter } from "../application/authService.js";
import { SessionService } from "../application/sessionService.js";
import { AxiomaTokenProvider } from "../infrastructure/axioma/tokens.js";
import { JsonSessionRepository } from "../infrastructure/sessions.js";
import { initUsers } from "../infrastructure/users.js";
import { config } from "../infrastructure/config.js";
import { enterAuthContext } from "../infrastructure/authContext.js";
import { checkPathRbac } from "./rbac.js";
import { createCameraViaEquipment, deleteCameraViaEquipment, ensureCamerasFresh, updateCameraViaEquipment, useEquipmentSource, } from "../infrastructure/equipmentCameras.js";
import { deleteCamera, getCamera, listCameras, upsertCamera } from "../infrastructure/cameraStore.js";
import { cameraProbeOnline, captureSnapshot, dropCachedSnapshot, getCachedSnapshot, markCameraOffline, putCachedSnapshot, } from "../infrastructure/ffmpeg.js";
import { cameraHasLiveFrame, subscribeLiveMjpeg } from "../infrastructure/mjpegHub.js";
import { listEvents } from "../infrastructure/axioma/events.js";
import { getArchiveStore, segmentPublic } from "../infrastructure/archive/store.js";
import { readRecorderStatus } from "../infrastructure/archive/status.js";
import { archiveMp4Url, buildPlayback, fetchRecordingRange, flussonicEnabled, publicFlussonicStatus, streamNameForCamera, } from "../infrastructure/flussonic.js";
import { analyticsPayloadError, buildAnalyticsPayload } from "../application/analyticsService.js";
import { journal } from "../application/eventsService.js";
import { getNnEvent, listNnEvents, publicNnEvent, readNnStatus, resolveNnMedia, updateNnEventStatus, } from "../infrastructure/nnStore.js";
import { connectNnModel, deleteUploadedModel, disconnectNnModel, publicNnModelsPayload, saveUploadedModel, validateWeightsFile, resolveNnModelFile, } from "../infrastructure/nnModels.js";
import { restartNnWorker, stopNnWorker } from "../infrastructure/nnWorker.js";
import { getAuthContext } from "../infrastructure/authContext.js";
import { getRootPath, rewriteSpaHtml, withRootPath } from "./prefix.js";
const PUBLIC_PREFIXES = ["/health", "/favicon.ico", "/assets/", "/api/auth/login"];
function isPublic(urlPath, method) {
    if (urlPath === "/" || urlPath === "/login")
        return true;
    if (PUBLIC_PREFIXES.some((p) => urlPath === p || urlPath.startsWith(p)))
        return true;
    if (method === "GET" && !urlPath.startsWith("/api") && !urlPath.startsWith("/cameras/api") && !urlPath.startsWith("/archive/api") && !urlPath.startsWith("/events/")) {
        return true;
    }
    return false;
}
function clientKey(req) {
    if (["1", "true", "yes", "on"].includes((process.env.TRUST_X_FORWARDED_FOR || "").toLowerCase())) {
        const xff = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
        if (xff)
            return `xff:${xff}`;
    }
    return `ip:${req.ip || "unknown"}`;
}
function cookiePath(req) {
    return getRootPath(req) || "/";
}
function setSessionCookie(req, reply, sessionId) {
    reply.setCookie("session", sessionId, {
        httpOnly: true,
        maxAge: 3600 * 24,
        sameSite: config.COOKIE_SAMESITE,
        secure: config.COOKIE_SECURE,
        path: cookiePath(req),
    });
}
function spaHtml(req) {
    return rewriteSpaHtml(readFileSync(path.join(config.WEB_DIST, "index.html"), "utf8"), getRootPath(req));
}
export async function createApp() {
    const app = Fastify({ logger: true, trustProxy: true });
    await app.register(cookie);
    const sessions = new JsonSessionRepository();
    sessions.initialize();
    initUsers();
    const sessionService = new SessionService(sessions, config.SESSION_TTL_MS);
    const authService = new AuthService(new AxiomaTokenProvider());
    const limiter = new LoginRateLimiter(config.LOGIN_RATE_WINDOW_SEC, config.LOGIN_RATE_LIMIT_MAX);
    app.addHook("onRequest", async (req, reply) => {
        const forwarded = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
        if (forwarded === "http" || forwarded === "https") {
            // trustProxy already handles proto
        }
        reply.header("X-Content-Type-Options", "nosniff");
        reply.header("X-Frame-Options", "DENY");
        reply.header("Referrer-Policy", "strict-origin-when-cross-origin");
        reply.header("Permissions-Policy", "geolocation=(), microphone=(), camera=()");
    });
    app.addHook("preHandler", async (req, reply) => {
        const urlPath = req.url.split("?")[0];
        if (isPublic(urlPath, req.method))
            return;
        const sessionId = req.cookies.session;
        const sess = sessionService.getServerSession(sessionId);
        if (!sess) {
            if (urlPath.startsWith("/api") || urlPath.includes("/api/") || urlPath.startsWith("/events/")) {
                return reply.code(401).send({ error: "Authentication required" });
            }
            return reply.redirect(withRootPath(req, "/"));
        }
        if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
            const header = String(req.headers["x-csrf-token"] || "");
            if (!header || header !== sess.csrfToken) {
                return reply.code(403).send({ error: "CSRF check failed" });
            }
        }
        const profile = profileFromSession({
            role: sess.role,
            roleId: sess.roleId,
            permissions: sess.permissions,
            protectIds: sess.protectIds,
            unrestricted: sess.unrestricted,
        });
        const blocked = checkPathRbac(urlPath, req.method, profile);
        if (blocked)
            return reply.code(blocked.status).send(blocked.body);
        req.access = profile;
        req.username = sess.username;
        req.csrfToken = sess.csrfToken;
        req.sessionId = sess.sessionId;
        const bundle = sessionService.bundleFromServerSession(sess);
        enterAuthContext({
            bundle,
            persist: async (updated) => {
                sessions.updateAuth(sess.sessionId, {
                    tokenAccess: updated.tokenAccess,
                    tokenRefresh: updated.tokenRefresh,
                    axiomaSession: updated.axiomaSession,
                });
            },
        });
    });
    app.get("/health", async () => ({
        status: "ok",
        rbac: "fail-closed",
        build: "ts-core-2026-12-25",
        cameras_source: config.CAMERAS_SOURCE,
        local_auth_only: config.LOCAL_AUTH_ONLY,
    }));
    app.post("/api/auth/login", async (req, reply) => {
        const body = (req.body || {});
        const username = String(body.username || "").trim();
        const password = String(body.password || "").trim();
        const key = clientKey(req);
        if (limiter.isBlocked(key)) {
            return reply.code(429).send({ error: "Слишком много неудачных попыток. Попробуйте позже." });
        }
        try {
            const login = await authService.login(username, password);
            const sess = sessionService.createServerSession(login);
            setSessionCookie(req, reply, sess.sessionId);
            limiter.clear(key);
            return {
                username: login.username,
                role: login.role,
                csrfToken: login.csrfToken,
                permissions: login.permissions,
                protectIds: login.protectIds,
                unrestricted: login.unrestricted,
            };
        }
        catch (err) {
            limiter.recordFailure(key);
            const message = err instanceof AuthenticationError ? err.message : "Неверный логин или пароль";
            return reply.code(401).send({ error: message });
        }
    });
    app.get("/api/auth/me", async (req, reply) => {
        const sess = sessionService.getServerSession(req.cookies.session);
        if (!sess)
            return reply.code(401).send({ error: "Authentication required" });
        return {
            username: sess.username,
            role: sess.role,
            csrfToken: sess.csrfToken,
            permissions: sess.permissions,
            protectIds: sess.protectIds,
            unrestricted: sess.unrestricted,
        };
    });
    app.get("/logout", async (req, reply) => {
        return reply.redirect(withRootPath(req, "/"));
    });
    app.post("/logout", async (req, reply) => {
        sessions.delete(req.cookies.session);
        reply.clearCookie("session", { path: cookiePath(req) });
        return { ok: true };
    });
    const profileOf = (req) => {
        if (!req.access)
            throw Object.assign(new Error("Forbidden"), { statusCode: 403 });
        return req.access;
    };
    app.get("/cameras/api/list", async (req) => {
        await ensureCamerasFresh();
        return visibleCameras(profileOf(req), listCameras()).map(publicView);
    });
    app.get("/cameras/api/status", async (req) => {
        await ensureCamerasFresh();
        const items = {};
        for (const cam of visibleCameras(profileOf(req), listCameras())) {
            if (cameraHasLiveFrame(cam.id)) {
                items[cam.id] = "online";
                continue;
            }
            const online = cameraProbeOnline(cam.id);
            if (online == null)
                continue;
            items[cam.id] = online ? "online" : "offline";
        }
        return { success: true, items };
    });
    app.get("/cameras/api/me", async (req) => {
        const profile = profileOf(req);
        const all = listCameras();
        const visible = visibleCameras(profile, all);
        return {
            rbac: "fail-closed",
            role: profile.role,
            permissions: [...profile.permissions].sort(),
            protect_ids: profile.protectIds,
            unrestricted: profile.unrestricted,
            cameras_total: all.length,
            cameras_visible: visible.length,
            cameras_source_equipment: useEquipmentSource(),
        };
    });
    app.post("/cameras/api", async (req, reply) => {
        const profile = profileOf(req);
        const payload = req.body;
        if (!payload || typeof payload !== "object")
            return reply.code(400).send({ success: false, error: "Ожидается объект камеры" });
        if (!profile.unrestricted && !profile.permissions.has("admin")) {
            const pid = payload.protect_id == null ? null : Number(payload.protect_id);
            if (pid == null || !canAccessProtect(profile, pid)) {
                return reply.code(403).send({ success: false, error: "Недостаточно прав для объекта защиты" });
            }
        }
        if (useEquipmentSource()) {
            try {
                const cam = await createCameraViaEquipment(payload);
                return reply.code(201).send({ success: true, camera: publicView(cam) });
            }
            catch (err) {
                console.warn("Equipment create fallback", err);
            }
        }
        try {
            const cam = upsertCamera(payload, true);
            return reply.code(201).send({ success: true, camera: publicView(cam) });
        }
        catch (err) {
            return reply.code(400).send({ success: false, error: err instanceof Error ? err.message : String(err) });
        }
    });
    app.patch("/cameras/api/:camId", async (req, reply) => {
        const camId = req.params.camId;
        const existing = getCamera(camId);
        if (existing && !canAccessProtect(profileOf(req), existing.protect_id ?? null)) {
            return reply.code(403).send({ success: false, error: "Forbidden" });
        }
        const payload = { ...req.body, id: camId };
        if (useEquipmentSource()) {
            try {
                const cam = await updateCameraViaEquipment(camId, payload);
                return { success: true, camera: publicView(cam) };
            }
            catch (err) {
                console.warn("Equipment update fallback", err);
            }
        }
        try {
            const cam = upsertCamera(payload, false);
            return { success: true, camera: publicView(cam) };
        }
        catch (err) {
            const code = err.code === "NOT_FOUND" ? 404 : 400;
            return reply.code(code).send({ success: false, error: err instanceof Error ? err.message : String(err) });
        }
    });
    app.delete("/cameras/api/:camId", async (req, reply) => {
        const camId = req.params.camId;
        const existing = getCamera(camId);
        if (existing && !canAccessProtect(profileOf(req), existing.protect_id ?? null)) {
            return reply.code(403).send({ success: false, error: "Forbidden" });
        }
        if (useEquipmentSource()) {
            try {
                await deleteCameraViaEquipment(camId);
                dropCachedSnapshot(camId);
                return { success: true };
            }
            catch (err) {
                console.warn("Equipment delete fallback", err);
            }
        }
        try {
            const ok = deleteCamera(camId);
            if (!ok)
                return reply.code(404).send({ success: false, error: "Камера не найдена" });
            dropCachedSnapshot(camId);
            return { success: true };
        }
        catch (err) {
            return reply.code(500).send({ success: false, error: err instanceof Error ? err.message : String(err) });
        }
    });
    app.get("/cameras/api/barrier-events", async (req, reply) => {
        const q = req.query;
        const date2 = q.date2 || new Date().toISOString().slice(0, 10);
        const date1 = q.date1 || new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
        const limit = Math.max(1, Math.min(Number(q.limit || 50), 500));
        try {
            const events = await listEvents({ date1, date2, limit, sample: q.sample });
            const items = events
                .filter((e) => {
                const code = String(e.Equipment_Code || "").toLowerCase();
                const type = String(e.Equipment_Type || "").toLowerCase();
                const name = String(e.Equipment_Name || "").toLowerCase();
                return (code === "gate" || type.includes("ворот") || name.includes("ворот")) && canAccessProtect(profileOf(req), eventProtectId(e));
            })
                .slice(0, limit)
                .map((e) => {
                const open = e.Event_Result === 1 || e.Event_Result === "1" || e.Event_Result === true;
                return {
                    action: open ? "open" : "close",
                    label: open ? "ОТКРЫТИЕ" : "ОТКАЗАНО",
                    gate: e.Equipment_Name || e.Equipment_Type || "ворота",
                    time: e.Event_Time || "",
                    detail: [e.Region_Name, e.Region_Place, e.Client_Place, e.Event_Phone].filter(Boolean).join(" · "),
                };
            });
            return { success: true, items };
        }
        catch (err) {
            return reply.code(502).send({ success: false, error: `Не удалось загрузить события: ${err}`, items: [] });
        }
    });
    app.get("/cameras/api/:camId/snapshot", async (req, reply) => {
        const camId = req.params.camId;
        const cam = getCamera(camId);
        if (!cam)
            return reply.code(404).send("Camera not found");
        if (!canAccessProtect(profileOf(req), cam.protect_id ?? null))
            return reply.code(403).send("Forbidden");
        const cached = getCachedSnapshot(camId);
        if (cached && (cameraProbeOnline(camId) || cameraHasLiveFrame(camId))) {
            return reply.header("Cache-Control", "public, max-age=3").type("image/jpeg").send(cached);
        }
        if (cached) {
            return reply.header("Cache-Control", "public, max-age=3").type("image/jpeg").send(cached);
        }
        if (cameraProbeOnline(camId) === false && !cameraHasLiveFrame(camId)) {
            return reply.code(503).send("Stream unavailable");
        }
        const jpeg = await captureSnapshot(cam);
        if (jpeg) {
            putCachedSnapshot(camId, jpeg);
            return reply.header("Cache-Control", "no-cache, no-store").type("image/jpeg").send(jpeg);
        }
        if (!cameraHasLiveFrame(camId) && cameraProbeOnline(camId) !== true)
            markCameraOffline(camId);
        return reply.code(503).send("Stream unavailable");
    });
    app.get("/cameras/api/live-grid", async (req, reply) => {
        const raw = String(req.query.ids || "");
        const ids = [...new Set(raw.split(",").map((item) => item.trim()).filter(Boolean))].slice(0, 25);
        const profile = profileOf(req);
        const cameras = ids
            .map((id) => getCamera(id))
            .filter((cam) => Boolean(cam && canAccessProtect(profile, cam.protect_id ?? null) && (cam.rtsp_url || "").trim()));
        reply.hijack();
        reply.raw.writeHead(200, {
            "Content-Type": "multipart/x-mixed-replace; boundary=frame",
            "Cache-Control": "no-cache, no-store, must-revalidate",
        });
        reply.raw.flushHeaders();
        let closed = false;
        const pending = new Map();
        const flush = () => {
            if (closed || reply.raw.writableEnded)
                return;
            for (const [camId, jpeg] of pending) {
                pending.delete(camId);
                if (!/^[\w.:-]+$/.test(camId))
                    continue;
                reply.raw.write(`--frame\r\nX-Camera-Id: ${camId}\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpeg.length}\r\n\r\n`);
                reply.raw.write(jpeg);
                reply.raw.write("\r\n");
            }
        };
        const unsubs = cameras
            .map((cam) => subscribeLiveMjpeg(cam.id, (cam.rtsp_url || "").trim(), (jpeg) => {
            pending.set(cam.id, jpeg);
            flush();
        }))
            .filter((unsub) => Boolean(unsub));
        const stop = () => {
            if (closed)
                return;
            closed = true;
            for (const unsub of unsubs)
                unsub();
            try {
                reply.raw.end();
            }
            catch {
                // ignore
            }
        };
        req.raw.on("close", stop);
        if (!unsubs.length)
            stop();
    });
    app.get("/cameras/api/:camId/stream", async (req, reply) => {
        const camId = req.params.camId;
        const cam = getCamera(camId);
        if (!cam)
            return reply.code(404).send("Camera not found");
        if (!canAccessProtect(profileOf(req), cam.protect_id ?? null))
            return reply.code(403).send("Forbidden");
        const rtsp = (cam.rtsp_url || "").trim();
        if (!rtsp)
            return reply.code(503).send("No RTSP URL configured");
        reply.hijack();
        reply.raw.writeHead(200, {
            "Content-Type": "multipart/x-mixed-replace; boundary=frame",
            "Cache-Control": "no-cache, no-store, must-revalidate",
        });
        reply.raw.flushHeaders();
        let closed = false;
        const unsub = subscribeLiveMjpeg(camId, rtsp, (jpeg) => {
            if (closed || reply.raw.writableEnded)
                return;
            reply.raw.write(`--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpeg.length}\r\n\r\n`);
            reply.raw.write(jpeg);
            reply.raw.write("\r\n");
        });
        const stop = () => {
            if (closed)
                return;
            closed = true;
            unsub?.();
            try {
                reply.raw.end();
            }
            catch {
                // ignore
            }
        };
        req.raw.on("close", stop);
        if (!unsub)
            stop();
    });
    function parseTs(value) {
        if (!value)
            return null;
        const n = Number(value);
        if (Number.isFinite(n))
            return n;
        const dt = new Date(value);
        if (Number.isNaN(dt.getTime()))
            throw new Error(`Некорректное время: ${value}`);
        return dt.getTime() / 1000;
    }
    function effectiveProvider(requested) {
        const mode = (requested || config.ARCHIVE_PLAYBACK || "auto").trim().toLowerCase();
        if (mode === "auto")
            return flussonicEnabled() ? "flussonic" : "local";
        if (mode === "flussonic" && flussonicEnabled())
            return "flussonic";
        return "local";
    }
    app.get("/archive/api/status", async (req) => {
        const store = getArchiveStore();
        return {
            archive_enabled: Boolean(config.ARCHIVE_ENABLED) && !config.isVercel,
            vercel: config.isVercel,
            retention_days: config.ARCHIVE_RETENTION_DAYS,
            segment_seconds: config.ARCHIVE_SEGMENT_SECONDS,
            archive_dir: config.ARCHIVE_DIR,
            recorder: readRecorderStatus(),
            disk: config.ARCHIVE_ENABLED ? store.diskStats() : {},
            recording_enabled_cameras: visibleCameras(profileOf(req), listCameras())
                .filter((c) => c.recording_enabled)
                .map(publicView),
            provider: effectiveProvider(),
            flussonic: publicFlussonicStatus(),
        };
    });
    app.get("/archive/api", async (req, reply) => {
        const q = req.query;
        const cameraId = q.camera_id;
        if (cameraId) {
            const cam = getCamera(cameraId);
            if (cam && !canAccessProtect(profileOf(req), cam.protect_id ?? null)) {
                return reply.code(403).send({ success: false, error: "Доступ запрещён", segments: [] });
            }
        }
        let fromTs;
        let toTs;
        try {
            fromTs = parseTs(q.from);
            toTs = parseTs(q.to);
        }
        catch (err) {
            return reply.code(400).send({ success: false, error: err instanceof Error ? err.message : String(err) });
        }
        const limit = Math.max(1, Math.min(Number(q.limit || 200), 2000));
        const provider = effectiveProvider(q.provider);
        if (provider === "flussonic") {
            if (!cameraId)
                return reply.code(400).send({ success: false, error: "Укажите camera_id", segments: [] });
            const cam = getCamera(cameraId);
            if (!cam)
                return reply.code(404).send({ success: false, error: "Камера не найдена", segments: [] });
            const stream = streamNameForCamera(cam);
            const rng = await fetchRecordingRange(stream);
            const now = Date.now() / 1000;
            if (fromTs == null || toTs == null) {
                if (rng) {
                    if (fromTs == null)
                        fromTs = Math.max(rng.from, rng.to - 6 * 3600);
                    if (toTs == null)
                        toTs = rng.to;
                }
                else {
                    toTs = toTs ?? now;
                    fromTs = fromTs ?? toTs - 6 * 3600;
                }
            }
            if (fromTs > toTs)
                [fromTs, toTs] = [toTs, fromTs];
            const playback = buildPlayback({
                stream,
                fromTs,
                toTs,
                chunkSec: Number(q.chunk_seconds || config.FLUSSONIC_CHUNK_SECONDS),
                dvrRange: rng,
            });
            const chunks = playback.chunks.slice(0, limit);
            return {
                success: true,
                provider: "flussonic",
                stream,
                chunk_seconds: Math.max(30, Number(q.chunk_seconds || config.FLUSSONIC_CHUNK_SECONDS)),
                playback: {
                    hls_url: playback.hls_url,
                    mp4_url: playback.mp4_url,
                    embed_url: playback.embed_url,
                    live_hls_url: playback.live_hls_url,
                    from: playback.from,
                    to: playback.to,
                },
                segments: chunks,
                count: chunks.length,
                dvr_range: rng,
            };
        }
        if (config.isVercel || !config.ARCHIVE_ENABLED) {
            return reply.code(503).send({ success: false, error: "Локальный архив недоступен в этой среде", segments: [], provider: "local" });
        }
        const segments = getArchiveStore().listSegments({ cameraId, fromTs, toTs, limit });
        return { success: true, provider: "local", segments: segments.map(segmentPublic), count: segments.length };
    });
    app.get("/archive/api/playback", async (req, reply) => {
        if (!flussonicEnabled())
            return reply.code(503).send({ success: false, error: "Flussonic не настроен (FLUSSONIC_BASE_URL)" });
        const q = req.query;
        const cam = getCamera(q.camera_id);
        if (!cam)
            return reply.code(404).send({ success: false, error: "Камера не найдена" });
        if (!canAccessProtect(profileOf(req), cam.protect_id ?? null))
            return reply.code(403).send({ success: false, error: "Доступ запрещён" });
        let fromTs = parseTs(q.from);
        let toTs = parseTs(q.to);
        const stream = streamNameForCamera(cam);
        const rng = await fetchRecordingRange(stream);
        const now = Date.now() / 1000;
        if (toTs == null)
            toTs = rng ? rng.to : now;
        if (fromTs == null)
            fromTs = rng ? Math.max(rng.from, Math.trunc(toTs) - 3600) : toTs - 3600;
        if (fromTs > toTs)
            [fromTs, toTs] = [toTs, fromTs];
        const playback = buildPlayback({ stream, fromTs, toTs, chunkSec: Number(q.chunk_seconds || config.FLUSSONIC_CHUNK_SECONDS), dvrRange: rng });
        return { success: true, camera: publicView(cam), dvr_range: rng, chunk_seconds: config.FLUSSONIC_CHUNK_SECONDS, ...playback };
    });
    app.get("/archive/api/flussonic/media", async (req, reply) => {
        if (!flussonicEnabled())
            return reply.code(503).send({ success: false, error: "Flussonic не настроен" });
        const q = req.query;
        const stream = q.stream;
        const fromTs = Number(q.from);
        const duration = Number(q.duration);
        const download = q.download === "1";
        if (!stream || !Number.isFinite(fromTs) || !Number.isFinite(duration)) {
            return reply.code(400).send({ success: false, error: "Некорректные параметры" });
        }
        if (download && duration > 3600) {
            return reply.code(400).send({ success: false, error: "Максимальная длительность скачивания — 60 мин" });
        }
        const allowed = new Set(visibleCameras(profileOf(req), listCameras()).map(streamNameForCamera));
        if (!allowed.has(stream))
            return reply.code(404).send({ success: false, error: "Неизвестный поток" });
        const upstream = archiveMp4Url(stream, fromTs, duration);
        const headers = { "User-Agent": "Turnpike-Archive-Proxy/1.0", Accept: "*/*" };
        if (req.headers.range && !download)
            headers.Range = String(req.headers.range);
        let res;
        try {
            res = await fetch(upstream, { headers, signal: AbortSignal.timeout(download ? 300000 : 60000) });
        }
        catch (err) {
            return reply.code(502).send({ success: false, error: `Flussonic недоступен: ${err}` });
        }
        if (!res.ok && res.status !== 206) {
            return reply.code(502).send({ success: false, error: `Flussonic HTTP ${res.status}` });
        }
        reply.header("Cache-Control", "private, max-age=30");
        if (res.headers.get("content-length"))
            reply.header("Content-Length", res.headers.get("content-length"));
        if (res.headers.get("content-range"))
            reply.header("Content-Range", res.headers.get("content-range"));
        reply.header("Accept-Ranges", "bytes");
        if (download) {
            reply.header("Content-Disposition", `attachment; filename="${stream}_${fromTs}_${duration}s.mp4"`);
            reply.type("application/octet-stream");
        }
        else {
            reply.type(res.headers.get("content-type") || "video/mp4");
        }
        const buf = Buffer.from(await res.arrayBuffer());
        return reply.code(res.status).send(buf);
    });
    app.get("/archive/api/segment/:id", async (req, reply) => {
        if (config.isVercel || !config.ARCHIVE_ENABLED)
            return reply.code(503).send({ success: false, error: "Архив недоступен" });
        const id = Number(req.params.id);
        const seg = getArchiveStore().getSegment(id);
        if (!seg)
            return reply.code(404).send({ success: false, error: "Сегмент не найден" });
        const cam = getCamera(seg.camera_id);
        if (!cam || !canAccessProtect(profileOf(req), cam.protect_id ?? null)) {
            return reply.code(403).send({ success: false, error: "Доступ запрещён" });
        }
        const file = getArchiveStore().resolveSegmentFile(seg);
        if (!file)
            return reply.code(404).send({ success: false, error: "Файл сегмента отсутствует" });
        reply.header("Accept-Ranges", "bytes");
        reply.header("Cache-Control", "private, max-age=60");
        return reply.type("video/mp4").send(readFileSync(file));
    });
    app.get("/api/analytics", async () => {
        try {
            return await buildAnalyticsPayload();
        }
        catch (err) {
            return analyticsPayloadError(err instanceof Error ? err.message : String(err));
        }
    });
    app.get("/api/events", async (req) => {
        const q = req.query;
        return journal({
            profile: profileOf(req),
            date1: q.date1,
            date2: q.date2,
            page: Number(q.page || 1),
            sample: q.sample,
        });
    });
    app.addContentTypeParser("application/octet-stream", { parseAs: "buffer", bodyLimit: 128 * 1024 * 1024 }, (_req, body, done) => {
        done(null, body);
    });
    app.get("/api/nn/status", async () => {
        const status = readNnStatus();
        const catalog = publicNnModelsPayload();
        return {
            success: true,
            model: catalog.active?.name || "R3D-18",
            connected: catalog.connected,
            active_id: catalog.active_id,
            ...status,
        };
    });
    app.get("/api/nn/models", async () => publicNnModelsPayload());
    app.post("/api/nn/models", { bodyLimit: 128 * 1024 * 1024 }, async (req, reply) => {
        const buf = Buffer.isBuffer(req.body) ? req.body : null;
        if (!buf)
            return reply.code(400).send({ success: false, error: "Передайте файл модели" });
        const decodeHeader = (value) => {
            try {
                return decodeURIComponent(value);
            }
            catch {
                return value;
            }
        };
        const filename = decodeHeader(String(req.headers["x-filename"] || "model.pt"));
        const name = decodeHeader(String(req.headers["x-model-name"] || ""));
        const connect = String(req.query.connect || "") === "1";
        try {
            const item = await saveUploadedModel(buf, filename, name);
            if (connect) {
                connectNnModel(item.id);
                await restartNnWorker();
            }
            return { ...publicNnModelsPayload(), item };
        }
        catch (err) {
            return reply.code(400).send({ success: false, error: err instanceof Error ? err.message : String(err) });
        }
    });
    app.post("/api/nn/models/disconnect", async () => {
        disconnectNnModel();
        stopNnWorker();
        return publicNnModelsPayload();
    });
    app.post("/api/nn/models/:id/connect", async (req, reply) => {
        const id = String(req.params.id || "");
        const file = resolveNnModelFile(id);
        if (!file)
            return reply.code(404).send({ success: false, error: "Модель не найдена" });
        try {
            await validateWeightsFile(file);
            connectNnModel(id);
            await restartNnWorker();
            return publicNnModelsPayload();
        }
        catch (err) {
            return reply.code(400).send({ success: false, error: err instanceof Error ? err.message : String(err) });
        }
    });
    app.delete("/api/nn/models/:id", async (req, reply) => {
        const id = String(req.params.id || "");
        try {
            deleteUploadedModel(id);
            return publicNnModelsPayload();
        }
        catch (err) {
            return reply.code(400).send({ success: false, error: err instanceof Error ? err.message : String(err) });
        }
    });
    app.get("/api/nn/events", async (req) => {
        const q = req.query;
        const items = listNnEvents(profileOf(req), q.q || "").map(publicNnEvent);
        return { success: true, items, count: items.length };
    });
    app.get("/api/nn/events/:id", async (req, reply) => {
        const id = Number(req.params.id);
        const event = Number.isFinite(id) ? getNnEvent(id) : null;
        if (!event || !canAccessProtect(profileOf(req), event.protect_id)) {
            return reply.code(404).send({ success: false, error: "Событие не найдено" });
        }
        return { success: true, item: publicNnEvent(event) };
    });
    app.post("/api/nn/events/:id/status", async (req, reply) => {
        const id = Number(req.params.id);
        const event = Number.isFinite(id) ? getNnEvent(id) : null;
        if (!event || !canAccessProtect(profileOf(req), event.protect_id)) {
            return reply.code(404).send({ success: false, error: "Событие не найдено" });
        }
        const status = String(req.body?.status || "");
        const updated = updateNnEventStatus(id, status);
        if (!updated)
            return reply.code(400).send({ success: false, error: "Некорректный статус" });
        return { success: true, item: publicNnEvent(updated) };
    });
    app.get("/api/nn/events/:id/:kind", async (req, reply) => {
        const id = Number(req.params.id);
        const kind = String(req.params.kind || "");
        const event = Number.isFinite(id) ? getNnEvent(id) : null;
        if (!event || !canAccessProtect(profileOf(req), event.protect_id)) {
            return reply.code(404).send({ success: false, error: "Событие не найдено" });
        }
        const rel = kind === "preview"
            ? event.preview_rel
            : kind === "overlay-preview"
                ? event.overlay_preview_rel
                : kind === "clip"
                    ? event.clip_rel
                    : kind === "overlay"
                        ? event.overlay_rel
                        : null;
        const file = resolveNnMedia(rel);
        if (!file)
            return reply.code(404).send({ success: false, error: "Файл не найден" });
        const type = kind === "preview" || kind === "overlay-preview" ? "image/jpeg" : "video/mp4";
        return reply.header("Cache-Control", "private, max-age=30").type(type).send(readFileSync(file));
    });
    app.get("/events/picture", async (req, reply) => {
        const gate = Number(req.query.gate);
        if (!Number.isFinite(gate) || gate < 1)
            return reply.code(400).send();
        const url = `${config.API_BASE_URL.replace(/\/$/, "")}/gate/picture?gate=${gate}`;
        const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
        if (!res.ok)
            return reply.code(res.status).send();
        let payload = (await res.text()).trim();
        if (!payload)
            return reply.code(204).send();
        if (payload.startsWith("{")) {
            try {
                const data = JSON.parse(payload);
                if (data.success === false)
                    return reply.code(404).send();
                payload = String(data.result || data.data || "").trim();
            }
            catch {
                // keep
            }
        }
        try {
            const jpg = Buffer.from(payload, "base64");
            return reply.header("Cache-Control", "private, max-age=60").type("image/jpeg").send(jpg);
        }
        catch {
            return reply.code(502).send();
        }
    });
    app.get("/events/store/:key", async (req, reply) => {
        const key = req.params.key;
        let storePath = "";
        try {
            storePath = Buffer.from(key, "base64url").toString("utf8");
        }
        catch {
            return reply.code(400).send();
        }
        if (!storePath.startsWith("/store/"))
            return reply.code(400).send();
        const headers = {};
        const ctx = getAuthContext();
        if (ctx?.bundle.tokenAccess) {
            headers.Authorization = `Bearer ${ctx.bundle.tokenAccess}`;
            if (ctx.bundle.axiomaSession)
                headers.Cookie = `session=${ctx.bundle.axiomaSession}`;
        }
        const res = await fetch(`${config.API_BASE_URL.replace(/\/$/, "")}${storePath}`, {
            headers,
            redirect: "follow",
            signal: AbortSignal.timeout(15000),
        });
        if (!res.ok)
            return reply.code(res.status).send();
        const ctype = (res.headers.get("content-type") || "").toLowerCase();
        if (ctype.startsWith("application/json") || ctype.startsWith("text/html"))
            return reply.code(404).send();
        if (!ctype.startsWith("image/"))
            return reply.code(415).send();
        return reply.header("Cache-Control", "private, max-age=60").type(ctype).send(Buffer.from(await res.arrayBuffer()));
    });
    if (existsSync(config.WEB_DIST)) {
        await app.register(fastifyStatic, { root: config.WEB_DIST, wildcard: false, index: false });
        app.get("/", async (req, reply) => reply.type("text/html").send(spaHtml(req)));
        app.setNotFoundHandler((req, reply) => {
            if (req.method === "GET" && !req.url.startsWith("/api") && !req.url.includes("/api/") && !req.url.startsWith("/events/")) {
                return reply.type("text/html").send(spaHtml(req));
            }
            return reply.code(404).send({ error: "Not found" });
        });
    }
    return app;
}
//# sourceMappingURL=app.js.map