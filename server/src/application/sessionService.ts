import type { AuthBundle, LoginResult, SessionRecord } from "../domain/auth.js";
import type { SessionRepository } from "./ports.js";

export class SessionService {
  constructor(
    private repository: SessionRepository,
    private ttlMs: number,
  ) {}

  createServerSession(login: LoginResult): SessionRecord {
    return this.repository.create({
      username: login.username,
      role: login.role,
      tokenAccess: login.tokenAccess,
      tokenRefresh: login.tokenRefresh,
      axiomaSession: login.axiomaSession,
      csrfToken: login.csrfToken,
      savedAtMs: login.savedAtMs,
      roleId: login.roleId,
      permissions: login.permissions,
      protectIds: login.protectIds,
      unrestricted: login.unrestricted,
    });
  }

  getServerSession(sessionId: string | null | undefined): SessionRecord | null {
    const session = this.repository.get(sessionId);
    if (!session) return null;
    if (this.isExpired(session.savedAtMs)) return null;
    return session;
  }

  deleteServerSession(sessionId: string | null | undefined): void {
    this.repository.delete(sessionId);
  }

  isExpired(savedAtMs: number | null | undefined): boolean {
    const saved = Number(savedAtMs || 0);
    return !saved || Date.now() - saved > this.ttlMs;
  }

  bundleFromServerSession(session: SessionRecord): AuthBundle {
    return {
      username: session.username,
      role: session.role,
      tokenAccess: session.tokenAccess,
      tokenRefresh: session.tokenRefresh,
      axiomaSession: session.axiomaSession,
      savedAtMs: session.savedAtMs,
      roleId: session.roleId,
      permissions: session.permissions || [],
      protectIds: session.protectIds || [],
      unrestricted: Boolean(session.unrestricted),
    };
  }
}
