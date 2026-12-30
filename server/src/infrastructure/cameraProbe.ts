import type { Camera } from "../domain/camera.js";
import { cameraHasLiveFrame } from "./mjpegHub.js";
import { markCameraOffline, markCameraOnline } from "./ffmpeg.js";
import { flussonicEnabled, probeLiveStream, streamNameForCamera } from "./flussonic.js";

const PROBE_CONCURRENCY = 10;
const PROBE_INTERVAL_MS = 10000;

async function mapPool<T>(items: T[], limit: number, worker: (item: T) => Promise<void>) {
  let index = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = items[index];
      index += 1;
      await worker(current);
    }
  });
  await Promise.all(runners);
}

export function startCameraStatusProbe(list: () => Camera[]): void {
  if (!flussonicEnabled()) return;
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await mapPool(list(), PROBE_CONCURRENCY, async (cam) => {
        if (cameraHasLiveFrame(cam.id)) {
          markCameraOnline(cam.id);
          return;
        }
        const online = await probeLiveStream(streamNameForCamera(cam));
        if (online) markCameraOnline(cam.id);
        else markCameraOffline(cam.id);
      });
    } finally {
      busy = false;
    }
  };
  void tick();
  setInterval(() => void tick(), PROBE_INTERVAL_MS);
}
