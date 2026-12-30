import { appUrl } from "./prefix";

export type SessionUser = {
  username: string;
  role: string;
  csrfToken: string;
  permissions: string[];
  protectIds: number[];
  unrestricted: boolean;
};

export type PublicCamera = {
  id: string;
  name: string;
  recording_enabled: boolean;
  mjpeg_url?: string;
  lat?: number;
  lng?: number;
  heading?: number;
  fov?: number;
  range_m?: number;
  protect_id?: number;
  flussonic_stream: string;
  has_stream: boolean;
  has_rtsp: boolean;
  on_map: boolean;
};

let csrfToken = "";

export function setCsrf(token: string) {
  csrfToken = token;
}

export function getCsrf() {
  return csrfToken;
}

async function request<T>(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
  const { timeoutMs = 15000, ...rest } = init;
  const headers = new Headers(rest.headers);
  if (rest.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  if (csrfToken && rest.method && !["GET", "HEAD"].includes(rest.method.toUpperCase())) {
    headers.set("X-CSRF-Token", csrfToken);
  }
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = rest.signal ? AbortSignal.any([rest.signal, timeout]) : timeout;
  init = rest;
  const res = await fetch(appUrl(url), { ...init, headers, credentials: "include", signal });
  const contentType = res.headers.get("content-type") || "";
  if (!res.ok) {
    let message = res.status === 401 ? "Authentication required" : res.statusText;
    if (contentType.includes("application/json")) {
      const data = (await res.json()) as { error?: string };
      message = data.error || message;
    } else {
      message = (await res.text()) || message;
    }
    throw Object.assign(new Error(message), { status: res.status });
  }
  if (contentType.includes("application/json")) return (await res.json()) as T;
  return undefined as T;
}

export async function login(username: string, password: string): Promise<SessionUser> {
  const user = await request<SessionUser>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ username, password }),
  });
  setCsrf(user.csrfToken);
  return user;
}

export async function fetchMe(): Promise<SessionUser | null> {
  try {
    const user = await request<SessionUser>("/api/auth/me");
    setCsrf(user.csrfToken);
    return user;
  } catch {
    return null;
  }
}

export async function logout(): Promise<void> {
  await request("/logout", { method: "POST" });
  setCsrf("");
}

export const api = {
  cameras: (signal?: AbortSignal) => request<PublicCamera[]>("/cameras/api/list", { signal }),
  cameraStatus: () => request<{ success: boolean; items: Record<string, "online" | "offline"> }>("/cameras/api/status"),
  cameraMe: () => request<Record<string, unknown>>("/cameras/api/me"),
  createCamera: (payload: Record<string, unknown>) =>
    request<{ success: boolean; camera: PublicCamera }>("/cameras/api", { method: "POST", body: JSON.stringify(payload) }),
  updateCamera: (id: string, payload: Record<string, unknown>) =>
    request<{ success: boolean; camera: PublicCamera }>(`/cameras/api/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  deleteCamera: (id: string) => request<{ success: boolean }>(`/cameras/api/${id}`, { method: "DELETE" }),
  barrierEvents: () => request<{ success: boolean; items: Array<Record<string, string>> }>("/cameras/api/barrier-events"),
  archiveStatus: () => request<Record<string, unknown>>("/archive/api/status"),
  archiveList: (params: URLSearchParams) => request<Record<string, unknown>>(`/archive/api?${params.toString()}`),
  analytics: () => request<Record<string, unknown>>("/api/analytics"),
  events: (params: URLSearchParams) => request<Record<string, unknown>>(`/api/events?${params.toString()}`),
  nnStatus: () => request<Record<string, unknown>>("/api/nn/status"),
  nnModels: () => request<NnModelsPayload>("/api/nn/models"),
  nnUploadModel: (file: File, name: string, connect = false) =>
    request<NnModelsPayload & { item: NnModel }>(`/api/nn/models${connect ? "?connect=1" : ""}`, {
      method: "POST",
      timeoutMs: 120000,
      headers: {
        "Content-Type": "application/octet-stream",
        "X-Filename": encodeURIComponent(file.name),
        "X-Model-Name": encodeURIComponent(name),
      },
      body: file,
    }),
  nnConnectModel: (id: string) =>
    request<NnModelsPayload>(`/api/nn/models/${encodeURIComponent(id)}/connect`, { method: "POST", timeoutMs: 60000 }),
  nnDisconnectModel: () => request<NnModelsPayload>("/api/nn/models/disconnect", { method: "POST" }),
  nnDeleteModel: (id: string) =>
    request<NnModelsPayload>(`/api/nn/models/${encodeURIComponent(id)}`, { method: "DELETE" }),
  nnEvents: (params?: URLSearchParams, signal?: AbortSignal) =>
    request<{ success: boolean; items: NnEvent[]; count: number }>(`/api/nn/events${params ? `?${params}` : ""}`, { signal }),
  nnEventStatus: (id: number, status: string) =>
    request<{ success: boolean; item: NnEvent }>(`/api/nn/events/${id}/status`, {
      method: "POST",
      body: JSON.stringify({ status }),
    }),
};

export type NnModel = {
  id: string;
  name: string;
  source: "builtin" | "trained" | "uploaded";
  filename: string;
  size: number;
  available: boolean;
  uploaded_at: number | null;
};

export type NnModelsPayload = {
  success: boolean;
  items: NnModel[];
  active_id: string | null;
  connected: boolean;
  connected_at: number | null;
  active: NnModel | null;
};

export type NnEvent = {
  id: number;
  camera_id: string;
  camera_name: string;
  label: string;
  description: string;
  started_at: number;
  ended_at: number;
  confidence: number;
  scores: Record<string, number>;
  status: string;
  dt: string;
  fragment: string;
  sev: 0 | 1 | 2;
  preview_url: string | null;
  overlay_preview_url: string | null;
  clip_url: string | null;
  overlay_url: string | null;
  boxes: {
    fps: number;
    width: number;
    height: number;
    peak: number;
    boxes: Array<{ x: number; y: number; w: number; h: number }>;
  } | null;
};
