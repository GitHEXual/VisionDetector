import { Permission, hasPermission, type AccessProfile } from "../domain/access.js";

const VIEW_PATH_PERMISSIONS: Array<[string, string]> = [
  ["/cameras", Permission.CAMERA_VIEW],
  ["/archive", Permission.ARCHIVE_VIEW],
  ["/analytics", Permission.ANALYTICS_VIEW],
  ["/neural", Permission.ANALYTICS_VIEW],
  ["/events", Permission.EVENTS_VIEW],
  ["/api/analytics", Permission.ANALYTICS_VIEW],
  ["/api/events", Permission.EVENTS_VIEW],
  ["/api/nn", Permission.EVENTS_VIEW],
];

const WRITE_PATH_PERMISSIONS: Array<[string, string]> = [
  ["/cameras/api", Permission.CAMERA_CONTROL],
  ["/api/nn/models", Permission.CAMERA_CONTROL],
];

const UNSAFE = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function matches(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(prefix + "/");
}

export function checkPathRbac(path: string, method: string, profile: AccessProfile | null): { status: number; body: string } | null {
  if (!profile) return { status: 403, body: "Authentication required" };
  const m = method.toUpperCase();
  if (UNSAFE.has(m)) {
    for (const [prefix, perm] of WRITE_PATH_PERMISSIONS) {
      if (matches(path, prefix) && !hasPermission(profile, perm)) return { status: 403, body: "Forbidden" };
    }
  }
  for (const [prefix, perm] of VIEW_PATH_PERMISSIONS) {
    if (matches(path, prefix) && !hasPermission(profile, perm)) return { status: 403, body: "Forbidden" };
  }
  return null;
}
