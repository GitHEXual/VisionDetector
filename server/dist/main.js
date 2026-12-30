import { createApp } from "./presentation/app.js";
import { config } from "./infrastructure/config.js";
import { ArchiveRecorder } from "./infrastructure/archive/recorder.js";
import { cameraProbeOnline, startSnapshotCache } from "./infrastructure/ffmpeg.js";
import { cameraHasLiveFrame } from "./infrastructure/mjpegHub.js";
import { startCameraStatusProbe } from "./infrastructure/cameraProbe.js";
import { listCameras } from "./infrastructure/cameraStore.js";
import { startNnWorker, stopNnWorker } from "./infrastructure/nnWorker.js";
const app = await createApp();
let recorder = null;
const inProcess = !["0", "false", "no", "off"].includes((process.env.ARCHIVE_IN_PROCESS || "true").toLowerCase());
if (!config.isVercel && config.ARCHIVE_ENABLED && inProcess) {
    recorder = new ArchiveRecorder();
    void recorder.runForever();
}
const shutdown = async () => {
    recorder?.requestStop();
    stopNnWorker();
    await app.close();
    process.exit(0);
};
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
await app.listen({ host: "0.0.0.0", port: config.PORT });
console.info(`Turnpike listening on ${config.PORT}`);
startCameraStatusProbe(listCameras);
startSnapshotCache(listCameras, (camId) => cameraHasLiveFrame(camId) || cameraProbeOnline(camId) === false);
startNnWorker();
//# sourceMappingURL=main.js.map