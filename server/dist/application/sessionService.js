export class SessionService {
    repository;
    ttlMs;
    constructor(repository, ttlMs) {
        this.repository = repository;
        this.ttlMs = ttlMs;
    }
    createServerSession(login) {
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
    getServerSession(sessionId) {
        const session = this.repository.get(sessionId);
        if (!session)
            return null;
        if (this.isExpired(session.savedAtMs))
            return null;
        return session;
    }
    deleteServerSession(sessionId) {
        this.repository.delete(sessionId);
    }
    isExpired(savedAtMs) {
        const saved = Number(savedAtMs || 0);
        return !saved || Date.now() - saved > this.ttlMs;
    }
    bundleFromServerSession(session) {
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
//# sourceMappingURL=sessionService.js.map