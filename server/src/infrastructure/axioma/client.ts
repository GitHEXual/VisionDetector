import { AuthorizationRequired, ExternalApiError, TransientExternalApiError, isTransientNullReferenceApiError } from "../../domain/errors.js";
import { getAuthContext } from "../authContext.js";
import { AxiomaTokenProvider } from "./tokens.js";

const tokens = new AxiomaTokenProvider();

function headersFromBundle(bundle: { tokenAccess: string; axiomaSession: string }): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${bundle.tokenAccess}`,
    "Content-Type": "application/json",
  };
  if (bundle.axiomaSession) headers.Cookie = `session=${bundle.axiomaSession}`;
  return headers;
}

async function parseTable(res: Response): Promise<Record<string, unknown>[]> {
  const payload = (await res.json()) as {
    success?: boolean;
    error?: string;
    result?: { Table?: Record<string, unknown>[] };
  };
  if (!payload.success) {
    const errorMsg = payload.error || "Неизвестная ошибка API";
    if (isTransientNullReferenceApiError(errorMsg)) throw new TransientExternalApiError();
    throw new ExternalApiError(`Внешний API вернул ошибку: ${errorMsg}`, 500);
  }
  return payload.result?.Table || [];
}

export async function axiomaRequest(
  baseUrl: string,
  method: string,
  action: string,
  opts: { params?: Record<string, string | number | boolean>; json?: unknown } = {},
): Promise<Record<string, unknown>[]> {
  const ctx = getAuthContext();
  if (!ctx) throw new AuthorizationRequired("Нет авторизации");
  const url = new URL(`${baseUrl.replace(/\/$/, "")}/${action}`);
  if (opts.params) {
    for (const [k, v] of Object.entries(opts.params)) url.searchParams.set(k, String(v));
  }

  const doFetch = () =>
    fetch(url, {
      method,
      headers: headersFromBundle(ctx.bundle),
      body: opts.json != null ? JSON.stringify(opts.json) : undefined,
      signal: AbortSignal.timeout(10000),
    });

  let res: Response;
  try {
    res = await doFetch();
  } catch (err) {
    throw new ExternalApiError("Не удалось подключиться к внешнему API.", 502);
  }

  if (res.status === 401 || res.status === 403) {
    try {
      const [access, refresh] = await tokens.refreshWithRefreshToken(ctx.bundle.tokenRefresh);
      ctx.bundle.tokenAccess = access;
      ctx.bundle.tokenRefresh = refresh;
      await ctx.persist(ctx.bundle);
      res = await doFetch();
    } catch {
      throw new ExternalApiError("Не удалось обновить авторизацию", 401);
    }
  }

  if (!res.ok) {
    const body = await res.text();
    if (isTransientNullReferenceApiError(body)) throw new TransientExternalApiError();
    throw new ExternalApiError(`Ошибка внешнего API: ${body}`, res.status);
  }
  return parseTable(res);
}

export async function axiomaList(resource: string, limit?: number): Promise<Record<string, unknown>[]> {
  const { config } = await import("../config.js");
  const params: Record<string, string | number | boolean> = { include_deleted: false };
  if (limit != null) params.limit = limit;
  return axiomaRequest(`${config.API_BASE_URL}/${resource}`, "GET", "list", { params });
}

export async function axiomaRead(resource: string, id: number): Promise<Record<string, unknown>> {
  const { config } = await import("../config.js");
  const rows = await axiomaRequest(`${config.API_BASE_URL}/${resource}`, "GET", "read", { params: { id } });
  if (!rows.length) throw new ExternalApiError("Запись не найдена", 404);
  return rows[0];
}
