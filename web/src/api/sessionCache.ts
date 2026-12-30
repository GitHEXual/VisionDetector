import { api, type NnEvent, type PublicCamera } from "./client";

let camerasCache: PublicCamera[] | null = null;
let eventsCache: NnEvent[] | null = null;
let prefetchTimer = 0;
let prefetching = false;

export function readCamerasCache() {
  return camerasCache;
}

export function writeCamerasCache(list: PublicCamera[]) {
  camerasCache = list;
}

export function readEventsCache() {
  return eventsCache;
}

export function writeEventsCache(list: NnEvent[]) {
  eventsCache = list;
}

export async function prefetchSessionData() {
  if (prefetching) return;
  prefetching = true;
  try {
    await Promise.allSettled([
      api.cameras().then((list) => {
        writeCamerasCache(list);
      }),
      api.nnEvents().then((payload) => {
        writeEventsCache(payload.items || []);
      }),
    ]);
  } finally {
    prefetching = false;
  }
}

export function startSessionPrefetch() {
  void prefetchSessionData();
  if (prefetchTimer) return;
  prefetchTimer = window.setInterval(() => {
    void prefetchSessionData();
  }, 15000);
}

export function stopSessionPrefetch() {
  if (!prefetchTimer) return;
  window.clearInterval(prefetchTimer);
  prefetchTimer = 0;
}
