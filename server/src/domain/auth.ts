export type AuthBundle = {
  username: string;
  role: string;
  tokenAccess: string;
  tokenRefresh: string;
  axiomaSession: string;
  savedAtMs: number;
  roleId: number | null;
  permissions: string[];
  protectIds: number[];
  unrestricted: boolean;
};

export type TokenCredentials = {
  access: string;
  refresh: string;
  session: string;
};

export type LoginResult = {
  username: string;
  role: string;
  csrfToken: string;
  savedAtMs: number;
  tokenAccess: string;
  tokenRefresh: string;
  axiomaSession: string;
  roleId: number | null;
  permissions: string[];
  protectIds: number[];
  unrestricted: boolean;
};

export type SessionRecord = {
  sessionId: string;
  username: string;
  role: string;
  csrfToken: string;
  tokenAccess: string;
  tokenRefresh: string;
  axiomaSession: string;
  savedAtMs: number;
  createdAt: number;
  expiresAt: number;
  roleId: number | null;
  permissions: string[];
  protectIds: number[];
  unrestricted: boolean;
};
