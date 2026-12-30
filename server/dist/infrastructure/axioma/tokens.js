import { config } from "../config.js";
const cache = new Map();
function extractSession(res) {
    const cookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
    for (const cookie of cookies) {
        const m = cookie.match(/(?:^|,\s*)session=([^;]+)/);
        if (m)
            return m[1];
    }
    const raw = res.headers.get("set-cookie") || "";
    const m = raw.match(/session=([^;]+)/);
    return m ? m[1] : null;
}
async function obtainTokens(username, password) {
    const body = new URLSearchParams({ login: username, password });
    const authRes = await fetch(`${config.HOST_AUTH}/authorize`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
        signal: AbortSignal.timeout(15000),
    });
    if (!authRes.ok)
        throw new Error(`Не удалось авторизоваться: ${await authRes.text()}`);
    const authData = (await authRes.json());
    if (!authData.success)
        throw new Error(`Ошибка авторизации: ${authData.error || "unknown"}`);
    const access = authData.result?.token_access;
    const refresh = authData.result?.token_refresh;
    if (!access || !refresh)
        throw new Error("Токены не получены");
    const loginRes = await fetch(`${config.HOST_AUTH}/login`, {
        headers: { Authorization: `Bearer ${access}` },
        signal: AbortSignal.timeout(15000),
    });
    if (!loginRes.ok)
        throw new Error(`Ошибка входа: ${await loginRes.text()}`);
    const loginData = (await loginRes.json());
    if (!loginData.success)
        throw new Error(`Ошибка входа: ${loginData.error || "unknown"}`);
    const session = extractSession(loginRes);
    if (!session)
        throw new Error("Сессия не получена");
    return { access, refresh, session };
}
export class AxiomaTokenProvider {
    async loginWithPassword(username, password) {
        const key = `${username}\0${password}`;
        const cached = cache.get(key);
        if (cached && Date.now() / 1000 - cached.obtainedAt < config.TOKEN_CACHE_TTL_SECONDS) {
            return { access: cached.access, refresh: cached.refresh, session: cached.session };
        }
        const tokens = await obtainTokens(username, password);
        cache.set(key, { ...tokens, obtainedAt: Date.now() / 1000 });
        return tokens;
    }
    async refreshWithRefreshToken(refreshToken) {
        const res = await fetch(`${config.HOST_AUTH}/refresh`, {
            headers: { Authorization: `Bearer ${refreshToken}` },
            signal: AbortSignal.timeout(15000),
        });
        if (!res.ok)
            throw new Error("Не удалось обновить токены");
        const data = (await res.json());
        if (!data.success)
            throw new Error(`Ошибка обновления токенов: ${data.error}`);
        const access = data.result?.token_access;
        const refresh = data.result?.token_refresh;
        if (!access || !refresh)
            throw new Error("Токены не получены при refresh");
        return [access, refresh];
    }
}
//# sourceMappingURL=tokens.js.map