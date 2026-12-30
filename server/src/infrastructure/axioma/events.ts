import { ExternalApiError, TransientExternalApiError, isTransientNullReferenceApiError } from "../../domain/errors.js";
import { config } from "../config.js";

export async function listEvents(opts: {
  date1: string;
  date2: string;
  limit?: number;
  sample?: string | null;
  timeoutMs?: number;
}): Promise<Record<string, unknown>[]> {
  const url = new URL(`${config.API_BASE_URL.replace(/\/$/, "")}/axgate.Event/list`);
  url.searchParams.set("date1", opts.date1);
  url.searchParams.set("date2", opts.date2);
  url.searchParams.set("limit", String(opts.limit ?? 20));
  if (opts.sample) url.searchParams.set("sample", opts.sample);
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(opts.timeoutMs ?? 15000) });
  } catch {
    throw new ExternalApiError("Не удалось подключиться к API событий.", 502);
  }
  if (!res.ok) throw new ExternalApiError(`Ошибка API событий: ${await res.text()}`, res.status);
  const payload = (await res.json()) as {
    success?: boolean;
    error?: string;
    message?: string;
    result?: { Table?: Record<string, unknown>[] };
  };
  if (payload.success === false) {
    const err = String(payload.error || payload.message || "");
    if (isTransientNullReferenceApiError(err)) throw new TransientExternalApiError();
    throw new ExternalApiError(`API событий вернул ошибку: ${err || "неизвестно"}`, 502);
  }
  return payload.result?.Table || [];
}
