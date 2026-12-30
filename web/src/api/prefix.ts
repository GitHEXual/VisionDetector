declare global {
  interface Window {
    __APP_PREFIX__?: string;
  }
}

export function appPrefix(): string {
  if (typeof window !== "undefined" && window.__APP_PREFIX__) return window.__APP_PREFIX__;
  const base = import.meta.env.BASE_URL || "/";
  if (!base || base === "/" || base === "./") return "";
  return base.replace(/\/$/, "");
}

export function appUrl(path: string): string {
  if (!path) return appPrefix() || "/";
  if (/^https?:\/\//i.test(path)) return path;
  const abs = path.startsWith("/") ? path : `/${path}`;
  return `${appPrefix()}${abs}`;
}
