import { AsyncLocalStorage } from "node:async_hooks";
const storage = new AsyncLocalStorage();
export function runWithAuthContext(ctx, fn) {
    return storage.run(ctx, fn);
}
export function enterAuthContext(ctx) {
    storage.enterWith(ctx);
}
export function getAuthContext() {
    return storage.getStore();
}
//# sourceMappingURL=authContext.js.map