import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import { config } from "./config.js";
const USERS_FILE = path.join(config.DATA_DIR, "users.json");
function load() {
    try {
        if (existsSync(USERS_FILE)) {
            const parsed = JSON.parse(readFileSync(USERS_FILE, "utf8"));
            if (parsed && typeof parsed === "object")
                return parsed;
        }
    }
    catch {
        return {};
    }
    return {};
}
function save(data) {
    try {
        mkdirSync(path.dirname(USERS_FILE), { recursive: true });
        writeFileSync(USERS_FILE, JSON.stringify(data, null, 2), "utf8");
    }
    catch {
        // best-effort on read-only FS
    }
}
function hashPassword(password) {
    return bcrypt.hashSync(password, 12);
}
function verifyPassword(password, storedHash) {
    if (!storedHash)
        return false;
    if (storedHash.startsWith("$2")) {
        try {
            return bcrypt.compareSync(password, storedHash);
        }
        catch {
            return false;
        }
    }
    if (storedHash.length === 64) {
        return createHash("sha256").update(password, "utf8").digest("hex") === storedHash;
    }
    return false;
}
export function initUsers() {
    const users = load();
    if (!users.admin) {
        users.admin = { password: hashPassword("admin"), role: "ADMIN" };
        save(users);
        console.info("Создан администратор по умолчанию (admin / admin)");
        console.warn("Учётная запись admin / admin небезопасна для продакшена");
    }
}
export function authenticateLocal(username, password) {
    const users = load();
    let key = username.trim();
    let user = users[key];
    if (!user) {
        const found = Object.keys(users).find((name) => name.toLowerCase() === key.toLowerCase());
        if (found) {
            key = found;
            user = users[found];
        }
    }
    if (!user)
        return null;
    if (!verifyPassword(password, user.password || ""))
        return null;
    if (user.password && user.password.length === 64 && !user.password.startsWith("$2")) {
        user.password = hashPassword(password);
        users[key] = user;
        save(users);
    }
    return { username: key, role: user.role || "USER" };
}
export function getUserAccess(username) {
    const users = load();
    let key = username.trim();
    let user = users[key];
    if (!user) {
        const found = Object.keys(users).find((name) => name.toLowerCase() === key.toLowerCase());
        if (found)
            user = users[found];
    }
    if (!user)
        return null;
    return {
        role: user.role || "USER",
        role_id: user.role_id ?? null,
        protect_ids: user.protect_ids || [],
        people_id: user.people_id ?? null,
        unrestricted: Boolean(user.unrestricted),
        permissions: Array.isArray(user.permissions) ? user.permissions.map(String) : null,
    };
}
//# sourceMappingURL=users.js.map