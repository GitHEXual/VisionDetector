import { config } from "../infrastructure/config.js";
const SAFE_PATH_PREFIX_RE = /^\/[A-Za-z0-9_.~/-]+$/;
export function normalizePrefix(prefix) {
    if (!prefix)
        return "";
    let value = prefix.trim();
    if (!value)
        return "";
    if (!value.startsWith("/"))
        value = `/${value}`;
    if (value.length > 1)
        value = value.replace(/\/$/, "");
    return value;
}
export function sanitizeForwardedPrefix(raw) {
    if (!raw)
        return "";
    const s = raw.trim();
    if (!s || s.length > 512)
        return "";
    if (/[\r\n\x00]/.test(s))
        return "";
    if (s.includes("://") || s.startsWith("//"))
        return "";
    if (s.includes("@") || s.includes("?") || s.includes("#"))
        return "";
    const normalized = normalizePrefix(s);
    if (!normalized || normalized.startsWith("//"))
        return "";
    const parts = normalized.split("/").filter(Boolean);
    if (parts.some((p) => p === "." || p === ".."))
        return "";
    if (normalized === "/")
        return "";
    if (!SAFE_PATH_PREFIX_RE.test(normalized))
        return "";
    return normalized;
}
export function getRootPath(req) {
    const hdr = String(req.headers["x-forwarded-prefix"] || "").trim();
    if (hdr) {
        const safe = sanitizeForwardedPrefix(hdr);
        if (safe)
            return safe;
    }
    return sanitizeForwardedPrefix(config.ROOT_PATH);
}
export function withRootPath(req, path) {
    if (!path)
        return getRootPath(req) || "/";
    if (path.includes("://"))
        return path;
    const abs = path.startsWith("/") ? path : `/${path}`;
    const root = getRootPath(req);
    if (!root)
        return abs;
    if (abs === "/")
        return `${root}/`;
    return `${root}${abs}`;
}
export function rewriteSpaHtml(html, prefix) {
    const safe = sanitizeForwardedPrefix(prefix);
    const base = safe ? `${safe}/` : "/";
    let out = html.replace(/(\s(?:src|href)=["'])\/(?!\/)/g, `$1${base}`);
    const inject = `<script>window.__APP_PREFIX__=${JSON.stringify(safe)};</script>`;
    if (out.includes("</head>"))
        out = out.replace("</head>", `${inject}</head>`);
    else
        out = `${inject}${out}`;
    return out;
}
//# sourceMappingURL=prefix.js.map