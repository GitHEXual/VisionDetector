import { listCameras } from "../infrastructure/cameraStore.js";
import { listEvents } from "../infrastructure/axioma/events.js";
import { axiomaList } from "../infrastructure/axioma/client.js";
import { config } from "../infrastructure/config.js";
const EVENT_LIMIT_PER_DAY = 500;
function parseEventDt(row) {
    const raw = row.Event_Time;
    if (raw == null)
        return null;
    const s = String(raw).trim();
    if (!s || ["—", "-", "null", "None"].includes(s))
        return null;
    const dt = new Date(s.endsWith("Z") ? s : s);
    return Number.isNaN(dt.getTime()) ? null : dt;
}
const ANALYTICS_EVENT_TIMEOUT_MS = 3500;
async function eventsForDay(d) {
    const s = d.toISOString().slice(0, 10);
    try {
        return {
            rows: await listEvents({ date1: s, date2: s, limit: EVENT_LIMIT_PER_DAY, timeoutMs: ANALYTICS_EVENT_TIMEOUT_MS }),
            failed: false,
        };
    }
    catch (err) {
        console.warn("analytics events", s, err);
        return { rows: [], failed: true };
    }
}
async function safeCount(resource) {
    try {
        const rows = await axiomaList(resource);
        return rows.length;
    }
    catch {
        return 0;
    }
}
function operationRow(row) {
    const dt = parseEventDt(row);
    const timeS = dt
        ? `${String(dt.getDate()).padStart(2, "0")}.${String(dt.getMonth() + 1).padStart(2, "0")}.${dt.getFullYear()} ${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")}`
        : String(row.Event_Time || "—");
    const ok = row.Event_Result === 1;
    const detail = [row.Client_Name, row.Event_Phone].filter(Boolean).map(String).join(" · ") || "—";
    return {
        time: timeS,
        action: ok ? "Проезд разрешён" : "В проезде отказано",
        detail,
        source: String(row.Equipment_Name || row.Region_Name || "Событие"),
        duration: "—",
        color: ok ? "#ff6b35" : "#ef4444",
    };
}
export function analyticsPayloadError(message) {
    const z24 = Array(24).fill(0);
    const z7 = Array(7).fill(0);
    const heat = Array.from({ length: 7 }, () => [...z24]);
    const td = new Date();
    const labels7 = Array.from({ length: 7 }, (_, i) => {
        const d = new Date(td);
        d.setDate(td.getDate() - (6 - i));
        return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}`;
    });
    return {
        error: message,
        kpi: [],
        chart_hourly: {
            labels: Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, "0")}:00`),
            datasets: [
                { label: "Разрешено", data: [...z24], backgroundColor: "#ff6b35" },
                { label: "Отказ", data: [...z24], backgroundColor: "#ef4444" },
            ],
        },
        chart_doughnut: { labels: ["Нет данных"], data: [1], colors: ["#64748b"] },
        chart_7d: {
            labels: labels7,
            datasets: [
                { label: "Все события", data: [...z7], borderColor: "#ff6b35", backgroundColor: "rgba(255,107,53,0.12)" },
                { label: "Разрешено", data: [...z7], borderColor: "#22c55e", backgroundColor: "rgba(34,197,94,0.1)" },
                { label: "Отказ", data: [...z7], borderColor: "#f97316", backgroundColor: "rgba(249,115,22,0.1)" },
            ],
        },
        heatmap: heat,
        operations: [],
    };
}
export async function buildAnalyticsPayload() {
    const nCam = listCameras().length;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const days7 = Array.from({ length: 7 }, (_, i) => {
        const d = new Date(today);
        d.setDate(today.getDate() - (6 - i));
        return d;
    });
    const dailyResults = await Promise.all(days7.map(eventsForDay));
    const daily = dailyResults.map((item) => item.rows);
    const eventsError = dailyResults.some((item) => item.failed) ? "API событий недоступен, показаны локальные данные." : null;
    const labels7d = days7.map((d) => `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}`);
    const countsTotal = daily.map((rows) => rows.length);
    const countsOk = daily.map((rows) => rows.filter((r) => r.Event_Result === 1).length);
    const countsDenied = daily.map((rows, i) => rows.length - countsOk[i]);
    const todayRows = daily[daily.length - 1] || [];
    const hourOk = Array(24).fill(0);
    const hourDenied = Array(24).fill(0);
    for (const r of todayRows) {
        const dt = parseEventDt(r);
        if (!dt)
            continue;
        if (r.Event_Result === 1)
            hourOk[dt.getHours()] += 1;
        else
            hourDenied[dt.getHours()] += 1;
    }
    const heatmap = Array.from({ length: 7 }, () => Array(24).fill(0));
    const merged = daily.flat();
    let nightWeek = 0;
    let deniedWeek = 0;
    for (const r of merged) {
        if (r.Event_Result !== 1)
            deniedWeek += 1;
        const dt = parseEventDt(r);
        if (!dt)
            continue;
        if (dt.getHours() >= 22 || dt.getHours() < 6)
            nightWeek += 1;
        const wd = (dt.getDay() + 6) % 7;
        heatmap[wd][dt.getHours()] += 1;
    }
    merged.sort((a, b) => (parseEventDt(b)?.getTime() || 0) - (parseEventDt(a)?.getTime() || 0));
    const operations = merged.slice(0, 20).map(operationRow);
    let refCounts = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    if (!config.LOCAL_AUTH_ONLY) {
        refCounts = await Promise.all([
            safeCount("axgate.Region"),
            safeCount("axgate.RegionType"),
            safeCount("axgate.City"),
            safeCount("axgate.Street"),
            safeCount("axgate.House"),
            safeCount("axgate.Partner"),
            safeCount("axgate.PartnerType"),
            safeCount("axgate.Client"),
            safeCount("axgate.Contact"),
            safeCount("axgate.ContactType"),
        ]);
    }
    const [nRegion, nRegionType, nCity, nStreet, nHouse, nPartner, nPartnerType, nClient, nContact, nContactType] = refCounts;
    const addr = nRegion + nRegionType + nCity + nStreet + nHouse;
    const partner = nPartner + nPartnerType;
    const client = nClient + nContact + nContactType;
    const refTotal = refCounts.reduce((a, b) => a + b, 0);
    let doughnutData = [addr, partner, client, nCam];
    let doughnutLabels = ["Территории и адреса", "Партнёры", "Клиенты и контакты", "Камеры (настроено)"];
    let doughnutColors = ["#ff6b35", "#8b5cf6", "#3b82f6", "#f59e0b"];
    if (doughnutData.reduce((a, b) => a + b, 0) === 0) {
        doughnutData = [1];
        doughnutLabels = ["Нет данных в справочниках"];
        doughnutColors = ["#64748b"];
    }
    const eventsWeek = countsTotal.reduce((a, b) => a + b, 0);
    const eventsToday = countsTotal[countsTotal.length - 1] || 0;
    return {
        error: eventsError,
        kpi: [
            { cls: "accent", label: "Событий сегодня", value: String(eventsToday), sub: `до ${EVENT_LIMIT_PER_DAY} записей за день из API` },
            { cls: "green", label: "Событий за 7 дней", value: String(eventsWeek), sub: "по дням (сумма дневных выборок)" },
            { cls: "orange", label: "Записей справочников", value: String(refTotal), sub: "активные строки по разделам API" },
            { cls: "purple", label: "Ночью 22–06", value: String(nightWeek), sub: "событий за неделю по времени записи" },
            { cls: "accent", label: "Камер в конфигурации", value: String(nCam), sub: "cameras.json / store" },
            { cls: "red", label: "Отказов в проезде", value: String(deniedWeek), sub: "за 7 дней в загруженных данных" },
        ],
        chart_hourly: {
            labels: Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, "0")}:00`),
            datasets: [
                { label: "Разрешено", data: hourOk, backgroundColor: "#ff6b35" },
                { label: "Отказ", data: hourDenied, backgroundColor: "#ef4444" },
            ],
        },
        chart_doughnut: { labels: doughnutLabels, data: doughnutData, colors: doughnutColors },
        chart_7d: {
            labels: labels7d,
            datasets: [
                { label: "Все события", data: countsTotal, borderColor: "#ff6b35", backgroundColor: "rgba(255,107,53,0.12)" },
                { label: "Разрешено", data: countsOk, borderColor: "#22c55e", backgroundColor: "rgba(34,197,94,0.1)" },
                { label: "Отказ", data: countsDenied, borderColor: "#f97316", backgroundColor: "rgba(249,115,22,0.1)" },
            ],
        },
        heatmap,
        operations,
    };
}
//# sourceMappingURL=analyticsService.js.map