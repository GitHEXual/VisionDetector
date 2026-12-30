import { normalizeCamera } from "../domain/camera.js";
import { AuthorizationRequired } from "../domain/errors.js";
import { config } from "./config.js";
import { axiomaList, axiomaRequest } from "./axioma/client.js";
import { listCameras, replaceCameras } from "./cameraStore.js";
import { applyRecordingFlags } from "./recordingFlags.js";
const CAMERA_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
function pick(row, ...keys) {
    const lower = Object.fromEntries(Object.entries(row).map(([k, v]) => [k.toLowerCase(), v]));
    for (const key of keys) {
        if (row[key] != null)
            return row[key];
        if (lower[key.toLowerCase()] != null)
            return lower[key.toLowerCase()];
    }
    return undefined;
}
function asInt(value) {
    if (value == null || value === "")
        return null;
    const n = Number(value);
    return Number.isFinite(n) ? Math.trunc(n) : null;
}
function asFloat(value) {
    if (value == null || value === "")
        return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}
function safeCameraId(code, numericId) {
    const raw = String(code || "").trim();
    if (raw && CAMERA_ID_RE.test(raw))
        return raw;
    if (raw) {
        const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64).replace(/^_+|_+$/g, "");
        if (cleaned && CAMERA_ID_RE.test(cleaned))
            return cleaned;
    }
    const nid = asInt(numericId);
    return nid != null ? `eq${nid}` : null;
}
function isCameraEquipment(row) {
    const typeId = asInt(pick(row, "Type", "type", "Equipment_Type", "EquipmentType"));
    if (config.EQUIPMENT_DEFAULT_TYPE)
        return typeId === config.EQUIPMENT_DEFAULT_TYPE;
    const rtsp = String(pick(row, "Rtsp", "rtsp", "RTSP") || "").trim();
    if (rtsp)
        return true;
    const typeName = String(pick(row, "Type_Name", "TypeName", "Equipment_Type_Name") || "").toLowerCase();
    return typeName.includes("камер") || typeName.includes("camera");
}
function equipmentRowToCamera(row) {
    if (!isCameraEquipment(row))
        return null;
    const numericId = asInt(pick(row, "id", "ID", "Equipment_ID", "EquipmentId"));
    const code = pick(row, "Code", "code", "Equipment_Code");
    const camId = safeCameraId(code, numericId);
    if (!camId)
        return null;
    const name = String(pick(row, "Name", "name", "Equipment_Name") || camId).trim();
    const entry = {
        id: camId,
        name,
        rtsp_url: String(pick(row, "Rtsp", "rtsp", "RTSP") || "").trim(),
    };
    const lat = asFloat(pick(row, "Lat", "lat"));
    const lng = asFloat(pick(row, "Lng", "lng", "Lon", "lon"));
    const heading = asFloat(pick(row, "Heading", "heading"));
    const fov = asFloat(pick(row, "Fov", "fov", "FOV"));
    const rangeM = asFloat(pick(row, "Range", "range", "Range_m", "range_m"));
    if (lat != null)
        entry.lat = lat;
    if (lng != null)
        entry.lng = lng;
    if (heading != null)
        entry.heading = heading;
    if (fov != null)
        entry.fov = fov;
    if (rangeM != null)
        entry.range_m = rangeM;
    const protectId = asInt(pick(row, "Protect", "ProtectId", "Protect_ID", "ProtectID", "protect_id", "protect"));
    if (protectId != null && protectId > 0)
        entry.protect_id = protectId;
    if (!entry.rtsp_url)
        return null;
    return normalizeCamera(entry, camId);
}
export function useEquipmentSource() {
    const source = config.CAMERAS_SOURCE;
    if (source === "json")
        return false;
    if (source === "equipment")
        return true;
    return !config.LOCAL_AUTH_ONLY;
}
let refreshInflight = null;
let lastRefreshAt = 0;
const REFRESH_TTL_MS = 15000;
export async function tryRefreshCameras() {
    if (!useEquipmentSource())
        return;
    if (refreshInflight)
        return refreshInflight;
    refreshInflight = (async () => {
        try {
            const rows = await axiomaList("axgate.Equipment", config.EQUIPMENT_LIST_LIMIT);
            const cams = rows.map(equipmentRowToCamera).filter((c) => Boolean(c));
            applyRecordingFlags(cams);
            replaceCameras(cams, false);
            lastRefreshAt = Date.now();
        }
        catch (err) {
            if (err instanceof AuthorizationRequired)
                return;
            console.warn("Equipment refresh failed", err);
        }
        finally {
            refreshInflight = null;
        }
    })();
    return refreshInflight;
}
export async function ensureCamerasFresh() {
    if (!useEquipmentSource())
        return;
    if (!listCameras().length) {
        await tryRefreshCameras();
        return;
    }
    if (Date.now() - lastRefreshAt > REFRESH_TTL_MS)
        void tryRefreshCameras();
}
export async function createCameraViaEquipment(payload) {
    const body = {
        Region: config.EQUIPMENT_DEFAULT_REGION,
        Phone: config.EQUIPMENT_DEFAULT_PHONE,
        Type: config.EQUIPMENT_DEFAULT_TYPE,
        Name: payload.name,
        Place: "",
        Code: payload.id,
        Rtsp: payload.rtsp_url,
        Lat: payload.lat,
        Lng: payload.lng,
        Heading: payload.heading,
        Fov: payload.fov,
        Range: payload.range_m,
        Protect: payload.protect_id,
    };
    await axiomaRequest(`${config.API_BASE_URL}/axgate.Equipment`, "POST", "create", { json: body });
    await tryRefreshCameras();
    const found = listCameras().find((c) => c.id === payload.id);
    if (!found)
        throw new Error("Камера создана, но не найдена после синхронизации");
    return found;
}
export async function updateCameraViaEquipment(camId, payload) {
    await tryRefreshCameras();
    const existing = listCameras().find((c) => c.id === camId);
    if (!existing)
        throw Object.assign(new Error("Камера не найдена"), { code: "NOT_FOUND" });
    await axiomaRequest(`${config.API_BASE_URL}/axgate.Equipment`, "PUT", "update", {
        json: {
            Code: camId,
            Name: payload.name ?? existing.name,
            Rtsp: payload.rtsp_url ?? existing.rtsp_url,
            Lat: payload.lat ?? existing.lat,
            Lng: payload.lng ?? existing.lng,
            Heading: payload.heading ?? existing.heading,
            Fov: payload.fov ?? existing.fov,
            Range: payload.range_m ?? existing.range_m,
            Protect: payload.protect_id ?? existing.protect_id,
        },
    });
    await tryRefreshCameras();
    return listCameras().find((c) => c.id === camId) || existing;
}
export async function deleteCameraViaEquipment(camId) {
    await axiomaRequest(`${config.API_BASE_URL}/axgate.Equipment`, "DELETE", "delete", { json: { Code: camId } });
    await tryRefreshCameras();
    return true;
}
//# sourceMappingURL=equipmentCameras.js.map