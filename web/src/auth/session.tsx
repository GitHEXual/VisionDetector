import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { fetchMe, login as apiLogin, logout as apiLogout, type SessionUser } from "../api/client";
import { startSessionPrefetch, stopSessionPrefetch } from "../api/sessionCache";

type SessionState = {
  user: SessionUser | null;
  ready: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  can: (perm: string) => boolean;
};

const Ctx = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    void fetchMe().then((next) => {
      setUser(next);
      setReady(true);
    });
  }, []);

  useEffect(() => {
    if (!user) {
      stopSessionPrefetch();
      return;
    }
    startSessionPrefetch();
    return () => stopSessionPrefetch();
  }, [user]);

  const value = useMemo<SessionState>(
    () => ({
      user,
      ready,
      login: async (username, password) => {
        const next = await apiLogin(username, password);
        setUser(next);
      },
      logout: async () => {
        await apiLogout();
        setUser(null);
      },
      can: (perm) => Boolean(user?.permissions.includes("admin") || user?.permissions.includes(perm)),
    }),
    [user, ready],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("SessionProvider missing");
  return ctx;
}
