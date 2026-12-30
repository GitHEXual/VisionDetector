import { AsyncLocalStorage } from "node:async_hooks";
import type { AuthBundle } from "../domain/auth.js";

export type AuthContext = {
  bundle: AuthBundle;
  persist: (bundle: AuthBundle) => Promise<void>;
};

const storage = new AsyncLocalStorage<AuthContext>();

export function runWithAuthContext<T>(ctx: AuthContext, fn: () => T): T {
  return storage.run(ctx, fn);
}

export function enterAuthContext(ctx: AuthContext): void {
  storage.enterWith(ctx);
}

export function getAuthContext(): AuthContext | undefined {
  return storage.getStore();
}
