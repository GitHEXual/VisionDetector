import { config } from "./infrastructure/config.js";
import { ArchiveRecorder } from "./infrastructure/archive/recorder.js";
if (config.isVercel) {
    console.error("Archive recorder is not supported on Vercel");
    process.exit(2);
}
if (!config.ARCHIVE_ENABLED) {
    console.error("ARCHIVE_ENABLED=false — exiting");
    process.exit(2);
}
const recorder = new ArchiveRecorder();
process.on("SIGINT", () => recorder.requestStop());
process.on("SIGTERM", () => recorder.requestStop());
await recorder.runForever();
//# sourceMappingURL=archiveMain.js.map