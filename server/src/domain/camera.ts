const CAMERA_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

export type Camera = {
  id: string;
  name: string;
  recording_enabled: boolean;
  rtsp_url?: string;
  preview_url?: string;
  mjpeg_url?: string;
  lat?: number;
  lng?: number;
  heading?: number;
  fov?: number;
  range_m?: number;
  protect_id?: number;
  flussonic_stream?: string;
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

function parseOptionalFloat(value: unknown, field: string): number | undefined {
  if (value == null || value === "") return undefined;
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(`${field}: ожидается число`);
  return n;
}

function parseOptionalInt(value: unknown, field: string): number | undefined {
  if (value == null || value === "") return undefined;
  if (typeof value === "boolean") throw new Error(`${field}: ожидается целое число`);
  const n = Number(value);
  if (!Number.isInteger(n)) throw new Error(`${field}: ожидается целое число`);
  return n;
}

function isHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return (u.protocol === "http:" || u.protocol === "https:") && Boolean(u.host);
  } catch {
    return false;
  }
}

function isRtspUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return (u.protocol === "rtsp:" || u.protocol === "rtsps:") && Boolean(u.hostname);
  } catch {
    return false;
  }
}

export function normalizeCamera(entry: unknown, index: number | string = "?"): Camera | null {
  if (!entry || typeof entry !== "object") return null;
  const raw = entry as Record<string, unknown>;
  const id = raw.id;
  if (typeof id !== "string" || !CAMERA_ID_RE.test(id)) return null;
  const name = raw.name;
  if (typeof name !== "string" || !name.trim()) return null;

  const preview = String(raw.preview_url || "").trim();
  const rtsp = String(raw.rtsp_url || "").trim();
  const mjpeg = String(raw.mjpeg_url || "").trim();
  const mjpegOk = Boolean(mjpeg) && isHttpUrl(mjpeg);
  if (mjpeg && !mjpegOk) return null;
  if (!preview && !rtsp && !mjpegOk) return null;
  if (preview && !isHttpUrl(preview)) return null;
  if (rtsp && !isRtspUrl(rtsp)) return null;

  let lat: number | undefined;
  let lng: number | undefined;
  let heading: number | undefined;
  let fov: number | undefined;
  let rangeM: number | undefined;
  let protectId: number | undefined;
  try {
    lat = parseOptionalFloat(raw.lat, "lat");
    lng = parseOptionalFloat(raw.lng, "lng");
    heading = parseOptionalFloat(raw.heading, "heading");
    fov = parseOptionalFloat(raw.fov, "fov");
    rangeM = parseOptionalFloat(raw.range_m, "range_m");
    protectId = parseOptionalInt(raw.protect_id, "protect_id");
  } catch {
    return null;
  }

  if (protectId != null && protectId <= 0) return null;
  if (lat != null && (lat < -90 || lat > 90)) return null;
  if (lng != null && (lng < -180 || lng > 180)) return null;
  if (heading != null) heading = ((heading % 360) + 360) % 360;
  if (fov != null && (fov < 1 || fov > 180)) return null;
  if (rangeM != null && (rangeM < 1 || rangeM > 500)) return null;

  let recording = false;
  if ("recording_enabled" in raw) {
    const v = raw.recording_enabled;
    if (typeof v === "boolean") recording = v;
    else if (typeof v === "number") recording = Boolean(v);
    else if (typeof v === "string") recording = ["1", "true", "yes", "on"].includes(v.trim().toLowerCase());
  }

  const out: Camera = { id, name: name.trim(), recording_enabled: recording };
  const flussonic = String(raw.flussonic_stream || "").trim();
  if (flussonic) out.flussonic_stream = flussonic;
  if (rtsp) out.rtsp_url = rtsp;
  if (preview) out.preview_url = preview;
  if (mjpegOk) out.mjpeg_url = mjpeg;
  if (lat != null) out.lat = lat;
  if (lng != null) out.lng = lng;
  if (heading != null) out.heading = heading;
  if (fov != null) out.fov = fov;
  if (rangeM != null) out.range_m = rangeM;
  if (protectId != null) out.protect_id = protectId;
  void index;
  return out;
}

export function publicView(cam: Camera): PublicCamera {
  const out: PublicCamera = {
    id: cam.id,
    name: cam.name,
    recording_enabled: Boolean(cam.recording_enabled),
    flussonic_stream: (cam.flussonic_stream || cam.id).trim(),
    has_stream: Boolean((cam.rtsp_url || "").trim() || cam.mjpeg_url),
    has_rtsp: Boolean((cam.rtsp_url || "").trim()),
    on_map: cam.lat != null && cam.lng != null,
  };
  if (cam.mjpeg_url) out.mjpeg_url = cam.mjpeg_url;
  for (const key of ["lat", "lng", "heading", "fov", "range_m", "protect_id"] as const) {
    if (cam[key] != null) out[key] = cam[key];
  }
  return out;
}
