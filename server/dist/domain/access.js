export const Permission = {
    ADMIN: "admin",
    CAMERA_VIEW: "camera.view",
    CAMERA_CONTROL: "camera.control",
    EVENTS_VIEW: "events.view",
    ANALYTICS_VIEW: "analytics.view",
    REFERENCES_EDIT: "references.edit",
    ARCHIVE_VIEW: "archive.view",
    ACCESS_MANAGE: "access.manage",
};
export const ADMIN_PERMISSIONS = new Set([
    Permission.ADMIN,
    Permission.CAMERA_VIEW,
    Permission.CAMERA_CONTROL,
    Permission.EVENTS_VIEW,
    Permission.ANALYTICS_VIEW,
    Permission.REFERENCES_EDIT,
    Permission.ARCHIVE_VIEW,
    Permission.ACCESS_MANAGE,
]);
export const VIEWER_PERMISSIONS = new Set([
    Permission.CAMERA_VIEW,
    Permission.EVENTS_VIEW,
    Permission.ANALYTICS_VIEW,
    Permission.ARCHIVE_VIEW,
]);
export function permissionsForRoleName(name) {
    const raw = (name || "").trim();
    const upper = raw.toUpperCase();
    if (!upper)
        return new Set(VIEWER_PERMISSIONS);
    if (["ADMIN", "SUPERADMIN", "АДМИН", "ADMINISTRATOR"].includes(upper) || upper.includes("ADMIN")) {
        return new Set(ADMIN_PERMISSIONS);
    }
    const perms = new Set(VIEWER_PERMISSIONS);
    if (["OPERATOR", "CONTROL", "ОПЕРАТОР", "ДИСПЕТЧЕР", "DISPATCH"].some((token) => upper.includes(token))) {
        perms.add(Permission.CAMERA_CONTROL);
    }
    if (["EDITOR", "REFERENCE", "СПРАВОЧНИК", "MANAGER", "МЕНЕДЖЕР"].some((token) => upper.includes(token))) {
        perms.add(Permission.REFERENCES_EDIT);
    }
    return perms;
}
export function hasPermission(profile, perm) {
    return profile.permissions.has(Permission.ADMIN) || profile.permissions.has(perm);
}
export function isAdmin(profile) {
    return profile.permissions.has(Permission.ADMIN);
}
export function seesAllProtects(profile) {
    return isAdmin(profile) || profile.unrestricted;
}
export function canAccessProtect(profile, protectId) {
    if (seesAllProtects(profile))
        return true;
    if (protectId == null)
        return false;
    const n = Number(protectId);
    if (!Number.isFinite(n))
        return false;
    return profile.protectIds.map(Number).includes(n);
}
export function profileFromSession(input) {
    const permissions = new Set(input.permissions ? [...input.permissions] : []);
    const unrestricted = Boolean(input.unrestricted) || permissions.has(Permission.ADMIN);
    return {
        role: input.role || null,
        roleId: input.roleId ?? null,
        roleIds: input.roleId != null ? [input.roleId] : [],
        permissions,
        protectIds: input.protectIds ? [...input.protectIds] : [],
        unrestricted,
    };
}
export function visibleCameras(profile, cameras) {
    if (seesAllProtects(profile))
        return [...cameras];
    const allowed = new Set(profile.protectIds.map(Number).filter((n) => Number.isFinite(n)));
    if (!allowed.size)
        return [];
    return cameras.filter((cam) => {
        if (cam.protect_id == null)
            return false;
        const n = Number(cam.protect_id);
        return Number.isFinite(n) && allowed.has(n);
    });
}
export function eventProtectId(event) {
    for (const key of [
        "ProtectId",
        "Protect_ID",
        "Protect",
        "protect_id",
        "protect",
        "ProtectID",
        "ObjectId",
        "Object_ID",
    ]) {
        const value = event[key];
        if (value == null)
            continue;
        const n = Number(value);
        if (Number.isFinite(n))
            return n;
    }
    return null;
}
//# sourceMappingURL=access.js.map