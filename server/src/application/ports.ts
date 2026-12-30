import type { SessionRecord, TokenCredentials } from "../domain/auth.js";

export type TokenProvider = {
  loginWithPassword(username: string, password: string): Promise<TokenCredentials>;
  refreshWithRefreshToken(refreshToken: string): Promise<[string, string]>;
};

export type SessionRepository = {
  initialize(): void;
  create(input: Omit<SessionRecord, "sessionId" | "createdAt" | "expiresAt"> & { ttlSeconds?: number }): SessionRecord;
  get(sessionId: string | null | undefined): SessionRecord | null;
  delete(sessionId: string | null | undefined): void;
  updateAuth(
    sessionId: string,
    tokens: { tokenAccess: string; tokenRefresh: string; axiomaSession?: string },
  ): void;
};
