import { paginateRecords } from "../domain/pagination.js";
import { canAccessProtect, eventProtectId } from "../domain/access.js";
import { listEvents } from "../infrastructure/axioma/events.js";
import { config } from "../infrastructure/config.js";
function enrichEvent(row) {
    const copy = { ...row };
    const dtStr = String(row.Event_Time || "");
    const dt = new Date(dtStr);
    copy.dt = Number.isNaN(dt.getTime())
        ? dtStr
        : `${String(dt.getDate()).padStart(2, "0")}.${String(dt.getMonth() + 1).padStart(2, "0")}.${dt.getFullYear()} ${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")}`;
    const result = row.Event_Result;
    const ok = result === 1 || result === "1" || result === true;
    copy.sev = ok ? 0 : 2;
    copy.sev_label = ok ? "Норма" : "Высокая";
    copy.status = "Обработано";
    copy.st_mod = "done";
    copy.event = `${ok ? "Проезд разрешен" : "В проезде отказано"} (${row.Equipment_Name || "Неизвестно"})`;
    const client = [row.Client_Name, row.Event_Phone, row.Client_Place].filter(Boolean).map(String);
    copy.detail = client.length ? client.join(" · ") : "Нет данных";
    copy.device = `${row.Region_Name || ""} (${row.Region_Place || ""})`;
    let photo = typeof row.Event_Photo === "string" ? row.Event_Photo.trim() : "";
    if (photo.startsWith("/var/ax/ax_server/store/"))
        photo = photo.replace("/var/ax/ax_server", "");
    let photoStorePath = null;
    const abs = photo.match(/^https?:\/\/[^/]+(\/store\/.*)$/);
    if (abs)
        photoStorePath = abs[1];
    else if (photo.startsWith("/store/"))
        photoStorePath = photo;
    copy.photo_store_key = photoStorePath
        ? Buffer.from(photoStorePath, "utf8").toString("base64url")
        : null;
    copy.photo_url = photoStorePath
        ? `/events/store/${copy.photo_store_key}`
        : photo.startsWith("http")
            ? photo
            : null;
    let gateId = null;
    for (const v of [row.Gate_ID, row.GateId, row.Gate, row.Equipment_ID, row.EquipmentId, row.Equipment, row.Equipment_Code]) {
        if (v == null)
            continue;
        if (typeof v === "number") {
            gateId = v;
            break;
        }
        const s = String(v).trim();
        if (/^\d+$/.test(s)) {
            gateId = Number(s);
            break;
        }
        const m = s.match(/(\d+)/);
        if (m) {
            gateId = Number(m[1]);
            break;
        }
    }
    if (gateId == null) {
        const m = String(row.Equipment_Name || "").match(/(\d+)/);
        if (m)
            gateId = Number(m[1]);
    }
    copy.gate_id = gateId;
    if (!copy.photo_url && gateId)
        copy.photo_url = `/events/picture?gate=${gateId}`;
    copy.search_blob = `${copy.event} ${copy.detail} ${copy.device} ${copy.dt}`.toLowerCase();
    return copy;
}
export async function journal(opts) {
    const date2 = opts.date2 || new Date().toISOString().slice(0, 10);
    const date1 = opts.date1 ||
        new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
    let error = null;
    let rows = [];
    try {
        const raw = await listEvents({ date1, date2, limit: 500, sample: opts.sample });
        rows = raw.filter((e) => canAccessProtect(opts.profile, eventProtectId(e))).map(enrichEvent);
    }
    catch (err) {
        error = `Ошибка загрузки событий: ${err instanceof Error ? err.message : String(err)}`;
    }
    const page = paginateRecords(rows, opts.page || 1, 20);
    return {
        error,
        date1,
        date2,
        sample: opts.sample || "",
        ...page,
    };
}
export { enrichEvent };
void config;
//# sourceMappingURL=eventsService.js.map