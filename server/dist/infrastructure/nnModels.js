import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, } from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "./config.js";
import { NN_DIR } from "./nnStore.js";
export const MODELS_DIR = path.join(NN_DIR, "models");
const ACTIVE_PATH = path.join(NN_DIR, "active.json");
const MIN_BYTES = 1_000_000;
const MAX_BYTES = 120 * 1024 * 1024;
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
function pythonBin() {
    return (process.env.PYTHON_PATH || "python").trim() || "python";
}
function ensureModelsDir() {
    mkdirSync(MODELS_DIR, { recursive: true });
}
function builtinCatalog() {
    return [
        {
            id: "r3d18-base",
            name: "R3D-18",
            source: "builtin",
            filename: "r3d18.pt",
            uploaded_at: null,
            file: path.join(REPO_ROOT, "r3d18.pt"),
        },
        {
            id: "r3d18-local",
            name: "R3D-18 · локальное обучение",
            source: "trained",
            filename: "r3d18.pt",
            uploaded_at: null,
            file: path.join(REPO_ROOT, "r3d18_run", "release", "r3d18.pt"),
        },
    ];
}
function fileInfo(file) {
    if (!existsSync(file))
        return { size: 0, available: false };
    try {
        const stat = statSync(file);
        return { size: stat.size, available: stat.isFile() && stat.size > 0 };
    }
    catch {
        return { size: 0, available: false };
    }
}
function readUploadedMeta(id) {
    const metaPath = path.join(MODELS_DIR, `${id}.json`);
    if (!existsSync(metaPath))
        return null;
    try {
        const data = JSON.parse(readFileSync(metaPath, "utf8"));
        if (!data?.id || data.id !== id)
            return null;
        return data;
    }
    catch {
        return null;
    }
}
export function listNnModels() {
    ensureModelsDir();
    const items = [];
    for (const item of builtinCatalog()) {
        const info = fileInfo(item.file);
        if (!info.available)
            continue;
        items.push({
            id: item.id,
            name: item.name,
            source: item.source,
            filename: item.filename,
            size: info.size,
            available: true,
            uploaded_at: item.uploaded_at,
        });
    }
    for (const name of readdirSync(MODELS_DIR)) {
        if (!name.endsWith(".json"))
            continue;
        const id = name.slice(0, -5);
        if (!/^upl_[a-f0-9]{12}$/.test(id))
            continue;
        const meta = readUploadedMeta(id);
        if (!meta)
            continue;
        const file = path.join(MODELS_DIR, `${id}.pt`);
        const info = fileInfo(file);
        if (!info.available)
            continue;
        items.push({
            id,
            name: meta.name,
            source: "uploaded",
            filename: meta.filename,
            size: info.size,
            available: true,
            uploaded_at: meta.uploaded_at,
        });
    }
    return items;
}
export function getNnModel(id) {
    return listNnModels().find((item) => item.id === id) ?? null;
}
export function resolveNnModelFile(id) {
    const builtin = builtinCatalog().find((item) => item.id === id);
    if (builtin)
        return fileInfo(builtin.file).available ? builtin.file : null;
    if (!/^upl_[a-f0-9]{12}$/.test(id))
        return null;
    const file = path.resolve(MODELS_DIR, `${id}.pt`);
    if (!file.startsWith(path.resolve(MODELS_DIR)))
        return null;
    return fileInfo(file).available ? file : null;
}
function defaultActive() {
    const fallback = listNnModels()[0];
    return {
        id: fallback?.id || "r3d18-base",
        connected: Boolean(fallback),
        connected_at: fallback ? Date.now() / 1000 : null,
    };
}
export function readActiveState() {
    if (!existsSync(ACTIVE_PATH))
        return defaultActive();
    try {
        const data = JSON.parse(readFileSync(ACTIVE_PATH, "utf8"));
        const id = String(data?.id || "");
        const model = getNnModel(id);
        if (!model)
            return defaultActive();
        return {
            id: model.id,
            connected: Boolean(data.connected),
            connected_at: data.connected_at == null ? null : Number(data.connected_at),
        };
    }
    catch {
        return defaultActive();
    }
}
function writeActiveState(state) {
    mkdirSync(NN_DIR, { recursive: true });
    writeFileSync(ACTIVE_PATH, JSON.stringify(state, null, 2), "utf8");
}
export function activeNnModel() {
    const state = readActiveState();
    const model = getNnModel(state.id);
    const file = model ? resolveNnModelFile(model.id) : null;
    return { state, model, file };
}
export function connectNnModel(id) {
    const model = getNnModel(id);
    const file = resolveNnModelFile(id);
    if (!model || !file)
        throw new Error("Модель не найдена");
    const state = { id: model.id, connected: true, connected_at: Date.now() / 1000 };
    writeActiveState(state);
    return state;
}
export function disconnectNnModel() {
    const current = readActiveState();
    const state = { id: current.id, connected: false, connected_at: current.connected_at };
    writeActiveState(state);
    return state;
}
export function sanitizeModelName(raw, fallback) {
    const name = raw.replace(/\s+/g, " ").trim().slice(0, 80);
    return name || fallback;
}
export function sanitizeUploadFilename(raw) {
    const base = path.basename(raw || "model.pt").replace(/[^\w.\-]+/g, "_");
    if (!base.toLowerCase().endsWith(".pt"))
        throw new Error("Нужен файл модели .pt");
    return base.slice(0, 120);
}
export function assertCheckpointBuffer(buf) {
    if (buf.length < MIN_BYTES)
        throw new Error("Файл слишком маленький для обученной модели R3D-18");
    if (buf.length > MAX_BYTES)
        throw new Error("Файл модели больше 120 МБ");
    if (!buf.subarray(0, 4).equals(ZIP_MAGIC))
        throw new Error("Файл не похож на чекпоинт PyTorch (.pt)");
}
export function validateWeightsFile(file) {
    const script = path.join(REPO_ROOT, "nn", "validate_weights.py");
    return new Promise((resolve, reject) => {
        const child = spawn(pythonBin(), [script, file], {
            cwd: path.join(REPO_ROOT, "nn"),
            windowsHide: true,
            stdio: ["ignore", "pipe", "pipe"],
        });
        let out = "";
        let err = "";
        const timer = setTimeout(() => {
            child.kill();
            reject(new Error("Проверка модели заняла слишком много времени"));
        }, 45000);
        child.stdout?.on("data", (chunk) => {
            out += String(chunk);
        });
        child.stderr?.on("data", (chunk) => {
            err += String(chunk);
        });
        child.on("error", (error) => {
            clearTimeout(timer);
            reject(error);
        });
        child.on("exit", (code) => {
            clearTimeout(timer);
            const line = out
                .trim()
                .split(/\r?\n/)
                .filter(Boolean)
                .at(-1);
            try {
                const data = JSON.parse(line || "{}");
                if (code === 0 && data.ok) {
                    resolve();
                    return;
                }
                reject(new Error(data.error || err.trim() || "Файл модели не подходит для распознавания R3D-18"));
            }
            catch {
                reject(new Error(err.trim() || "Не удалось проверить модель"));
            }
        });
    });
}
export async function saveUploadedModel(buf, filename, name) {
    assertCheckpointBuffer(buf);
    ensureModelsDir();
    const id = `upl_${randomBytes(6).toString("hex")}`;
    const safeName = sanitizeUploadFilename(filename);
    const tmp = path.join(MODELS_DIR, `${id}.tmp`);
    const dest = path.join(MODELS_DIR, `${id}.pt`);
    writeFileSync(tmp, buf);
    try {
        await validateWeightsFile(tmp);
        renameSync(tmp, dest);
        const meta = {
            id,
            name: sanitizeModelName(name, safeName.replace(/\.pt$/i, "")),
            filename: safeName,
            uploaded_at: Date.now() / 1000,
        };
        writeFileSync(path.join(MODELS_DIR, `${id}.json`), JSON.stringify(meta, null, 2), "utf8");
        const saved = getNnModel(id);
        if (!saved)
            throw new Error("Не удалось сохранить модель");
        return saved;
    }
    catch (error) {
        rmSync(tmp, { force: true });
        rmSync(dest, { force: true });
        rmSync(path.join(MODELS_DIR, `${id}.json`), { force: true });
        throw error;
    }
}
export function deleteUploadedModel(id) {
    if (!/^upl_[a-f0-9]{12}$/.test(id))
        throw new Error("Можно удалить только загруженную модель");
    const active = readActiveState();
    if (active.connected && active.id === id)
        throw new Error("Сначала отключите эту модель");
    rmSync(path.join(MODELS_DIR, `${id}.pt`), { force: true });
    rmSync(path.join(MODELS_DIR, `${id}.json`), { force: true });
}
export function publicNnModelsPayload() {
    const { state, model } = activeNnModel();
    return {
        success: true,
        items: listNnModels(),
        active_id: state.connected ? state.id : null,
        connected: state.connected,
        connected_at: state.connected_at,
        active: state.connected ? model : null,
    };
}
//# sourceMappingURL=nnModels.js.map