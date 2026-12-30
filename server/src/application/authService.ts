import { randomBytes } from "node:crypto";
import { AuthenticationError } from "../domain/errors.js";
import type { AuthBundle, LoginResult } from "../domain/auth.js";
import type { TokenProvider } from "./ports.js";
import { authenticateLocal } from "../infrastructure/users.js";
import { resolveForUser } from "./accessService.js";
import { runWithAuthContext } from "../infrastructure/authContext.js";
import { config } from "../infrastructure/config.js";

const LOCAL_TOKEN = "local";

export class LoginRateLimiter {
  private failures = new Map<string, number[]>();
  constructor(
    private windowSeconds: number,
    private maxFailures: number,
  ) {}

  private recent(key: string, now: number): number[] {
    return (this.failures.get(key) || []).filter((t) => now - t < this.windowSeconds);
  }

  isBlocked(key: string, now = Date.now() / 1000): boolean {
    const list = this.recent(key, now);
    this.failures.set(key, list);
    return list.length >= this.maxFailures;
  }

  recordFailure(key: string, now = Date.now() / 1000): void {
    const list = this.recent(key, now);
    list.push(now);
    this.failures.set(key, list);
  }

  clear(key: string): void {
    this.failures.delete(key);
  }
}

export class AuthService {
  constructor(
    private tokens: TokenProvider,
    private localAuthOnly = config.LOCAL_AUTH_ONLY,
  ) {}

  async login(username: string, password: string): Promise<LoginResult> {
    const savedAtMs = Date.now();
    const csrfToken = randomBytes(24).toString("base64url");
    const local = authenticateLocal(username, password);
    if (local) {
      const access = await resolveForUser(local.username);
      return {
        username: local.username,
        role: local.role || access.profile.role || "USER",
        csrfToken,
        savedAtMs,
        tokenAccess: LOCAL_TOKEN,
        tokenRefresh: LOCAL_TOKEN,
        axiomaSession: LOCAL_TOKEN,
        roleId: access.profile.roleId,
        permissions: [...access.profile.permissions],
        protectIds: access.profile.protectIds,
        unrestricted: access.profile.unrestricted || access.profile.permissions.has("admin"),
      };
    }

    if (this.localAuthOnly) {
      throw new AuthenticationError("Неверный логин или пароль. Локально: admin / admin");
    }

    let creds;
    try {
      creds = await this.tokens.loginWithPassword(username, password);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes("timeout") || msg.toLowerCase().includes("fetch")) {
        throw new AuthenticationError(
          "Сервер авторизации Axioma недоступен. Для локальной работы используйте admin / admin.",
        );
      }
      throw new AuthenticationError("Неверное имя пользователя или пароль");
    }

    const bootstrap: AuthBundle = {
      username,
      role: "USER",
      tokenAccess: creds.access,
      tokenRefresh: creds.refresh,
      axiomaSession: creds.session,
      savedAtMs,
      roleId: null,
      permissions: [],
      protectIds: [],
      unrestricted: false,
    };

    const access = await runWithAuthContext(
      { bundle: bootstrap, persist: async () => undefined },
      () => resolveForUser(username),
    );

    return {
      username,
      role: access.profile.role || "USER",
      csrfToken,
      savedAtMs,
      tokenAccess: creds.access,
      tokenRefresh: creds.refresh,
      axiomaSession: creds.session,
      roleId: access.profile.roleId,
      permissions: [...access.profile.permissions],
      protectIds: access.profile.protectIds,
      unrestricted: access.profile.unrestricted || access.profile.permissions.has("admin"),
    };
  }
}
