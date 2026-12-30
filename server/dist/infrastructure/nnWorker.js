import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { cameraHasLiveFrame } from "./mjpegHub.js";
import { cameraProbeOnline } from "./ffmpeg.js";
import { listCameras } from "./cameraStore.js";
import { config, REPO_ROOT } from "./config.js";
import { activeNnModel } from "./nnModels.js";
import { NN_DIR, writeWatchList } from "./nnStore.js";
let child = null;
let watchTimer = null;
let stopping = false;
function pythonBin() {
    return (process.env.PYTHON_PATH || "python").trim() || "python";
}
function refreshWatch() {
    const online = listCameras().filter((camera) => {
        if (!(camera.rtsp_url || "").trim())
            return false;
        return cameraHasLiveFrame(camera.id) || cameraProbeOnline(camera.id) === true;
    });
    writeWatchList(online);
}
function writeDisconnectedStatus() {
    mkdirSync(NN_DIR, { recursive: true });
    writeFileSync(path.join(NN_DIR, "status.json"), JSON.stringify({
        alive: false,
        ready: false,
        reason: "model_disconnected",
        watching: [],
        updated_at: Date.now() / 1000,
    }, null, 2), "utf8");
}
export function startNnWorker() {
    if (config.isVercel)
        return;
    stopping = false;
    const script = path.join(REPO_ROOT, "nn", "worker.py");
    const active = activeNnModel();
    if (!active.state.connected || !active.file) {
        writeDisconnectedStatus();
        console.warn("R3D-18 worker skipped: model is not connected");
        return;
    }
    if (!existsSync(script) || !existsSync(active.file)) {
        console.warn("R3D-18 worker skipped: model or script is missing");
        return;
    }
    refreshWatch();
    if (!watchTimer)
        watchTimer = setInterval(refreshWatch, 8000);
    if (child && !child.killed)
        return;
    child = spawn(pythonBin(), [script], {
        cwd: path.join(REPO_ROOT, "nn"),
        env: {
            ...process.env,
            TURNPIKE_DATA_DIR: config.DATA_DIR,
            FFMPEG_PATH: process.env.FFMPEG_PATH || "",
            R3D18_WEIGHTS: active.file,
            PYTHONUNBUFFERED: "1",
        },
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
    });
    child.stdout?.on("data", (chunk) => process.stdout.write(`[r3d18] ${chunk}`));
    child.stderr?.on("data", (chunk) => process.stderr.write(`[r3d18] ${chunk}`));
    child.on("exit", (code) => {
        console.warn("R3D-18 worker exited", code);
        child = null;
        if (!stopping)
            setTimeout(() => startNnWorker(), 5000);
    });
}
function killChild() {
    if (watchTimer)
        clearInterval(watchTimer);
    watchTimer = null;
    const current = child;
    if (current?.pid) {
        const pid = current.pid;
        current.kill();
        if (process.platform === "win32") {
            spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
        }
    }
    child = null;
    return current;
}
export function stopNnWorker() {
    stopping = true;
    killChild();
}
export async function restartNnWorker() {
    stopping = true;
    const current = killChild();
    if (current) {
        await new Promise((resolve) => {
            const timer = setTimeout(resolve, 4000);
            current.once("exit", () => {
                clearTimeout(timer);
                resolve();
            });
        });
    }
    startNnWorker();
}
//# sourceMappingURL=nnWorker.js.map