import {
  ADMIN_PERMISSIONS,
  VIEWER_PERMISSIONS,
  permissionsForRoleName,
  type AccessProfile,
} from "../domain/access.js";
import { axiomaList, axiomaRead } from "../infrastructure/axioma/client.js";
import { getUserAccess } from "../infrastructure/users.js";
import { config } from "../infrastructure/config.js";

type CacheEntry = { at: number; value: { profile: AccessProfile; authoritative: boolean } };
const cache = new Map<string, CacheEntry>();

function asInt(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

function rowId(row: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    if (row[key] == null) continue;
    const n = asInt(row[key]);
    if (n != null) return n;
  }
  return null;
}

function isLocalAdmin(local: { role: string; role_id: number | null }): boolean {
  const role = (local.role || "").toUpperCase();
  return role === "ADMIN" || role === "SUPERADMIN" || local.role_id === 1;
}

function profileFromLocal(local: NonNullable<ReturnType<typeof getUserAccess>>): AccessProfile {
  const admin = isLocalAdmin(local);
  let permissions: Set<string>;
  if (admin) permissions = new Set(ADMIN_PERMISSIONS);
  else if (local.permissions?.length) permissions = new Set(local.permissions);
  else permissions = new Set(VIEWER_PERMISSIONS);
  return {
    role: admin ? "ADMIN" : local.role || null,
    roleId: local.role_id,
    roleIds: local.role_id != null ? [local.role_id] : [],
    permissions,
    protectIds: (local.protect_ids || []).map(Number).filter((n) => Number.isFinite(n)),
    unrestricted: Boolean(local.unrestricted) || admin,
  };
}

function narrowProfile(): AccessProfile {
  return {
    role: "USER",
    roleId: null,
    roleIds: [],
    permissions: new Set(VIEWER_PERMISSIONS),
    protectIds: [],
    unrestricted: false,
  };
}

async function findPeopleId(username: string): Promise<number | null> {
  const local = getUserAccess(username);
  if (local?.people_id != null) return local.people_id;
  try {
    const rows = await axiomaList("axgate.People", 200);
    const needle = username.trim().toLowerCase();
    for (const row of rows) {
      for (const key of ["Login", "login", "UserName", "Username", "username", "Account", "Email", "Name"]) {
        if (String(row[key] || "").trim().toLowerCase() === needle) {
          return asInt(row.id ?? row.Id ?? row.ID ?? row.PeopleId);
        }
      }
    }
  } catch (err) {
    console.warn("People lookup failed", err);
  }
  return null;
}

async function resolveRemote(peopleId: number): Promise<{ profile: AccessProfile; authoritative: boolean }> {
  try {
    const roleRows = await axiomaList("axgate.UserRole");
    const roleIds = roleRows
      .filter((r) => asInt(r.People ?? r.people ?? r.PeopleId) === peopleId || true)
      .map((r) => rowId(r, ["RoleId", "Role_ID", "Role", "role_id", "role", "RoleID"]))
      .filter((n): n is number => n != null);
    // Prefer filtered list endpoint
    let ids = roleIds;
    try {
      const { axiomaRequest } = await import("../infrastructure/axioma/client.js");
      const filtered = await axiomaRequest(`${config.API_BASE_URL}/axgate.UserRole`, "GET", "list", {
        params: { people: peopleId },
      });
      ids = filtered
        .map((r) => rowId(r, ["RoleId", "Role_ID", "Role", "role_id", "role", "RoleID"]))
        .filter((n): n is number => n != null);
    } catch {
      ids = roleRows
        .filter((r) => asInt(r.People ?? r.people ?? r.PeopleId ?? r.people_id) === peopleId)
        .map((r) => rowId(r, ["RoleId", "Role_ID", "Role", "role_id", "role", "RoleID"]))
        .filter((n): n is number => n != null);
    }
    if (!ids.length) return { profile: narrowProfile(), authoritative: true };

    const protectIds: number[] = [];
    const permissions = new Set<string>();
    const roleNames: string[] = [];
    for (const roleId of ids) {
      try {
        const { axiomaRequest } = await import("../infrastructure/axioma/client.js");
        const protects = await axiomaRequest(`${config.API_BASE_URL}/axgate.ProtectRole`, "GET", "list", {
          params: { role: roleId },
        });
        for (const row of protects) {
          const pid = rowId(row, ["ProtectId", "Protect_ID", "Protect", "protect_id", "protect", "ProtectID"]);
          if (pid != null) protectIds.push(pid);
        }
      } catch {
        // ignore
      }
      try {
        const role = await axiomaRead("axgate.Role", roleId);
        const name = String(role.name || role.Name || role.title || role.Title || role.Code || "").trim();
        if (name && !roleNames.includes(name)) roleNames.push(name);
        for (const p of permissionsForRoleName(name)) permissions.add(p);
      } catch {
        for (const p of VIEWER_PERMISSIONS) permissions.add(p);
      }
    }
    if (!permissions.size) for (const p of VIEWER_PERMISSIONS) permissions.add(p);
    const unique: number[] = [];
    for (const pid of protectIds) if (!unique.includes(pid)) unique.push(pid);
    return {
      profile: {
        role: roleNames.join(" + ") || null,
        roleId: ids[0],
        roleIds: ids,
        permissions,
        protectIds: unique,
        unrestricted: permissions.has("admin"),
      },
      authoritative: true,
    };
  } catch (err) {
    console.warn("Remote access resolve failed", err);
    return { profile: narrowProfile(), authoritative: false };
  }
}

export async function resolveForUser(username: string): Promise<{ profile: AccessProfile; authoritative: boolean }> {
  const key = `access:${username}`;
  const cached = cache.get(key);
  if (cached && Date.now() / 1000 - cached.at < config.ACCESS_CACHE_TTL_SECONDS) return cached.value;

  const local = getUserAccess(username);
  if (local && isLocalAdmin(local)) {
    const value = { profile: profileFromLocal(local), authoritative: false };
    cache.set(key, { at: Date.now() / 1000, value });
    return value;
  }

  const peopleId = local?.people_id ?? (await findPeopleId(username));
  if (peopleId != null) {
    const remote = await resolveRemote(peopleId);
    if (remote.authoritative) {
      if (local) {
        const have = new Set(remote.profile.protectIds);
        for (const item of local.protect_ids || []) {
          const pid = Number(item);
          if (Number.isFinite(pid) && !have.has(pid)) {
            remote.profile.protectIds.push(pid);
            have.add(pid);
          }
        }
      }
      cache.set(key, { at: Date.now() / 1000, value: remote });
      return remote;
    }
  }

  const value = local
    ? { profile: profileFromLocal(local), authoritative: false }
    : { profile: narrowProfile(), authoritative: false };
  cache.set(key, { at: Date.now() / 1000, value });
  return value;
}
