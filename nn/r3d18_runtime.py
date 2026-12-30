"""R3D-18 runtime: load notebook weights, classify clips, build Grad-CAM overlays."""

from __future__ import annotations

import json
import shutil
import subprocess
from collections import deque
from pathlib import Path

import numpy as np
import torch
from torch import nn
from torchvision.models.video import r3d_18

LABELS = ("fight", "fall", "fire", "normal")
LABEL_RU = {
    "fight": "Драка",
    "fall": "Падение человека",
    "fire": "Огонь",
    "normal": "Обычная активность",
}
FPS, WIDTH, HEIGHT = 16, 224, 128
WINDOW = 4 * FPS
FILTER = (
    "fps=16,scale=224:128:force_original_aspect_ratio=decrease:force_divisible_by=2,"
    "pad=224:128:(ow-iw)/2:(oh-ih)/2:black,setsar=1"
)
MEAN = torch.tensor([0.43216, 0.394666, 0.37645])
STD = torch.tensor([0.22803, 0.22145, 0.216989])


def pick_device() -> torch.device:
    if torch.cuda.is_available():
        return torch.device("cuda")
    return torch.device("cpu")


def load_model(weights: Path, device: torch.device | None = None):
    device = device or pick_device()
    checkpoint = torch.load(weights, map_location="cpu", weights_only=True)
    if tuple(checkpoint["classes"]) != LABELS:
        raise ValueError(f"Expected labels {LABELS}")
    model = r3d_18(weights=None)
    model.fc = nn.Linear(model.fc.in_features, len(LABELS))
    state = {
        key: (value.float() if torch.is_floating_point(value) else value)
        for key, value in checkpoint["model"].items()
    }
    model.load_state_dict(state)
    model.eval().to(device)
    return model, device


def ffmpeg_bin() -> str:
    from os import environ

    configured = (environ.get("FFMPEG_PATH") or "").strip()
    if configured and Path(configured).is_file():
        return configured
    found = shutil.which("ffmpeg")
    if found:
        return found
    fallback = Path(r"C:\Program Files (x86)\ScreenREC\ffmpeg\ffmpeg.exe")
    if fallback.is_file():
        return str(fallback)
    raise RuntimeError("FFmpeg not found")


def frames_from_cmd(cmd: list[str]):
    size = WIDTH * HEIGHT * 3
    with subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as proc:
        try:
            while True:
                rgb = proc.stdout.read(size) if proc.stdout else b""
                if not rgb:
                    break
                if len(rgb) != size:
                    raise RuntimeError("Incomplete RGB frame")
                yield rgb
            if proc.wait():
                raise RuntimeError("FFmpeg decode failed")
        finally:
            if proc.poll() is None:
                proc.terminate()


def frames_from_file(path: Path):
    cmd = [
        ffmpeg_bin(),
        "-nostdin",
        "-v",
        "error",
        "-i",
        str(path),
        "-map",
        "0:v:0",
        "-an",
        "-vf",
        FILTER,
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "pipe:1",
    ]
    yield from frames_from_cmd(cmd)


def frames_from_rtsp(rtsp_url: str, seconds: float = 4.2):
    cmd = [
        ffmpeg_bin(),
        "-nostdin",
        "-v",
        "error",
        "-rtsp_transport",
        "tcp",
        "-stimeout",
        "5000000",
        "-i",
        rtsp_url,
        "-t",
        f"{seconds:.2f}",
        "-an",
        "-vf",
        FILTER,
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "pipe:1",
    ]
    yield from frames_from_cmd(cmd)


def sample_indices(count: int) -> list[int]:
    return [(i * count // 16 + (i + 1) * count // 16) // 2 for i in range(16)]


def preprocess(window: list[bytes]) -> torch.Tensor:
    count = len(window)
    if count < 16:
        raise ValueError("Need at least 16 frames")
    indices = sample_indices(count)
    rgb = b"".join(window[i] for i in indices)
    array = np.frombuffer(rgb, dtype=np.uint8).reshape(16, HEIGHT, WIDTH, 3).copy()
    tensor = torch.from_numpy(array).float() / 255.0
    tensor = (tensor - MEAN) / STD
    return tensor.permute(3, 0, 1, 2)


def windows_from_frames(frames: list[bytes]):
    window: deque[bytes] = deque(maxlen=WINDOW)
    end = last = 0
    for end, frame in enumerate(frames, 1):
        window.append(frame)
        if end >= WINDOW and (end - WINDOW) % FPS == 0:
            yield (end - WINDOW) / FPS, end / FPS, list(window), preprocess(list(window))
            last = end
    if end and (end != last or end < WINDOW):
        buf = list(window)
        if len(buf) >= 16:
            yield (end - len(buf)) / FPS, end / FPS, buf, preprocess(buf)


@torch.inference_mode()
def classify(model, clip: torch.Tensor, device: torch.device) -> dict:
    scores = model(clip.unsqueeze(0).to(device)).float().softmax(1)[0].tolist()
    prediction = LABELS[int(max(range(len(scores)), key=lambda i: scores[i]))]
    return {
        "prediction": prediction,
        "label_ru": LABEL_RU[prediction],
        "scores": dict(zip(LABELS, scores)),
        "confidence": max(scores),
    }


def predict_file(model, path: Path, device: torch.device):
    frames = list(frames_from_file(path))
    for start, end, _window, clip in windows_from_frames(frames):
        result = classify(model, clip, device)
        result.update({"start_s": start, "end_s": end})
        yield result


def gradcam_maps(model, clip: torch.Tensor, device: torch.device, class_index: int) -> np.ndarray:
    activations: list[torch.Tensor] = []
    gradients: list[torch.Tensor] = []

    def save_activation(_module, _inputs, output):
        activations.append(output)

    def save_gradient(_module, _grad_input, grad_output):
        gradients.append(grad_output[0])

    handle_fw = model.layer4.register_forward_hook(save_activation)
    handle_bw = model.layer4.register_full_backward_hook(save_gradient)
    try:
        model.zero_grad(set_to_none=True)
        logits = model(clip.unsqueeze(0).to(device))
        score = logits[0, class_index]
        score.backward()
        acts = activations[0][0]
        grads = gradients[0][0]
        weights = grads.mean(dim=(1, 2, 3), keepdim=True)
        cam = torch.relu((weights * acts).sum(dim=0))
        cam = cam - cam.min()
        cam = cam.detach()
        denom = float(cam.max()) or 1.0
        cam_t = (cam / denom)[None, None]
        cam_t = torch.nn.functional.interpolate(
            cam_t, size=(16, HEIGHT, WIDTH), mode="trilinear", align_corners=False
        )
        return cam_t[0, 0].cpu().numpy()
    finally:
        handle_fw.remove()
        handle_bw.remove()
        model.zero_grad(set_to_none=True)
        model.eval()


LABEL_COLOR = {
    "fight": (255, 107, 53),
    "fall": (253, 186, 116),
    "fire": (252, 92, 74),
    "normal": (125, 211, 252),
}


def resize_heat(heat: np.ndarray) -> np.ndarray:
    heat_img = np.clip(heat.astype(np.float32), 0, 1)
    if heat_img.shape == (HEIGHT, WIDTH):
        return heat_img
    ys = np.linspace(0, heat_img.shape[0] - 1, HEIGHT)
    xs = np.linspace(0, heat_img.shape[1] - 1, WIDTH)
    return heat_img[ys.astype(int)][:, xs.astype(int)]


def heat_box(heat: np.ndarray) -> dict[str, float]:
    heat_img = resize_heat(heat)
    peak = float(heat_img.max()) or 1.0
    thresh = max(0.38, float(np.quantile(heat_img, 0.86)), peak * 0.52)
    mask = heat_img >= thresh
    if int(mask.sum()) < 18:
        thresh = max(0.22, peak * 0.4)
        mask = heat_img >= thresh
    ys, xs = np.where(mask)
    if len(xs) == 0:
        return {"x": 0.18, "y": 0.16, "w": 0.64, "h": 0.68}
    x0, x1 = int(xs.min()), int(xs.max())
    y0, y1 = int(ys.min()), int(ys.max())
    pad_x = max(8, int(WIDTH * 0.05))
    pad_y = max(6, int(HEIGHT * 0.06))
    x0 = max(0, x0 - pad_x)
    y0 = max(0, y0 - pad_y)
    x1 = min(WIDTH - 1, x1 + pad_x)
    y1 = min(HEIGHT - 1, y1 + pad_y)
    min_w = int(WIDTH * 0.22)
    min_h = int(HEIGHT * 0.24)
    if x1 - x0 + 1 < min_w:
        extra = min_w - (x1 - x0 + 1)
        x0 = max(0, x0 - extra // 2)
        x1 = min(WIDTH - 1, x0 + min_w - 1)
    if y1 - y0 + 1 < min_h:
        extra = min_h - (y1 - y0 + 1)
        y0 = max(0, y0 - extra // 2)
        y1 = min(HEIGHT - 1, y0 + min_h - 1)
    return {
        "x": round(x0 / WIDTH, 4),
        "y": round(y0 / HEIGHT, 4),
        "w": round((x1 - x0 + 1) / WIDTH, 4),
        "h": round((y1 - y0 + 1) / HEIGHT, 4),
    }


def _paint_rect(frame: np.ndarray, x0: int, y0: int, x1: int, y1: int, color: tuple[int, int, int], thickness: int) -> None:
    frame[y0 : y0 + thickness, x0 : x1 + 1] = color
    frame[y1 - thickness + 1 : y1 + 1, x0 : x1 + 1] = color
    frame[y0 : y1 + 1, x0 : x0 + thickness] = color
    frame[y0 : y1 + 1, x1 - thickness + 1 : x1 + 1] = color


def overlay_frame(rgb: bytes, heat: np.ndarray, label: str = "fire") -> np.ndarray:
    frame = np.frombuffer(rgb, dtype=np.uint8).reshape(HEIGHT, WIDTH, 3).copy()
    box = heat_box(heat)
    x0 = int(box["x"] * WIDTH)
    y0 = int(box["y"] * HEIGHT)
    x1 = min(WIDTH - 1, x0 + max(1, int(box["w"] * WIDTH)) - 1)
    y1 = min(HEIGHT - 1, y0 + max(1, int(box["h"] * HEIGHT)) - 1)
    color = LABEL_COLOR.get(label, LABEL_COLOR["fire"])
    dimmed = (frame.astype(np.float32) * 0.48).astype(np.uint8)
    dimmed[y0 : y1 + 1, x0 : x1 + 1] = frame[y0 : y1 + 1, x0 : x1 + 1]
    _paint_rect(dimmed, x0, y0, x1, y1, color, 2)
    tick = max(10, min(18, (x1 - x0) // 4, (y1 - y0) // 3))
    dimmed[y0 : y0 + 3, x0 : x0 + tick] = color
    dimmed[y0 : y0 + tick, x0 : x0 + 3] = color
    dimmed[y0 : y0 + 3, x1 - tick + 1 : x1 + 1] = color
    dimmed[y0 : y0 + tick, x1 - 2 : x1 + 1] = color
    dimmed[y1 - 2 : y1 + 1, x0 : x0 + tick] = color
    dimmed[y1 - tick + 1 : y1 + 1, x0 : x0 + 3] = color
    dimmed[y1 - 2 : y1 + 1, x1 - tick + 1 : x1 + 1] = color
    dimmed[y1 - tick + 1 : y1 + 1, x1 - 2 : x1 + 1] = color
    return dimmed


def write_rgb_video(frames: list[np.ndarray], dest: Path, fps: int = FPS) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        ffmpeg_bin(),
        "-nostdin",
        "-v",
        "error",
        "-y",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-s",
        f"{WIDTH}x{HEIGHT}",
        "-r",
        str(fps),
        "-i",
        "pipe:0",
        "-an",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        str(dest),
    ]
    payload = b"".join(frame.tobytes() for frame in frames)
    subprocess.run(cmd, input=payload, check=True)


def write_jpeg(frame: np.ndarray, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        ffmpeg_bin(),
        "-nostdin",
        "-v",
        "error",
        "-y",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-s",
        f"{WIDTH}x{HEIGHT}",
        "-i",
        "pipe:0",
        "-frames:v",
        "1",
        str(dest),
    ]
    subprocess.run(cmd, input=frame.tobytes(), check=True)


def cam_at_frame(cam: np.ndarray, frame_index: int, frame_count: int) -> np.ndarray:
    if cam.shape[0] <= 1 or frame_count <= 1:
        return cam[0]
    position = frame_index * (cam.shape[0] - 1) / (frame_count - 1)
    return cam[int(round(position))]


def build_highlight(model, window: list[bytes], clip: torch.Tensor, device: torch.device, label: str, dest_dir: Path) -> dict:
    class_index = LABELS.index(label)
    cam = gradcam_maps(model, clip, device, class_index)
    overlays: list[np.ndarray] = []
    raws: list[np.ndarray] = []
    boxes: list[dict[str, float]] = []
    areas: list[float] = []
    for frame_index, rgb in enumerate(window):
        heat_t = cam_at_frame(cam, frame_index, len(window))
        raw = np.frombuffer(rgb, dtype=np.uint8).reshape(HEIGHT, WIDTH, 3)
        raws.append(raw)
        boxes.append(heat_box(heat_t))
        areas.append(float(resize_heat(heat_t).max()))
        overlays.append(overlay_frame(rgb, heat_t, label))
    clip_path = dest_dir / "clip.mp4"
    overlay_path = dest_dir / "overlay.mp4"
    preview_path = dest_dir / "preview.jpg"
    overlay_preview = dest_dir / "overlay.jpg"
    boxes_path = dest_dir / "boxes.json"
    write_rgb_video(raws, clip_path, fps=FPS)
    write_rgb_video(overlays, overlay_path, fps=FPS)
    peak = int(np.argmax(areas))
    write_jpeg(raws[peak], preview_path)
    write_jpeg(overlays[peak], overlay_preview)
    boxes_payload = {"fps": FPS, "width": WIDTH, "height": HEIGHT, "peak": peak, "boxes": boxes}
    boxes_path.write_text(json.dumps(boxes_payload, ensure_ascii=False), encoding="utf-8")
    return {
        "clip": str(clip_path),
        "overlay": str(overlay_path),
        "preview": str(preview_path),
        "overlay_preview": str(overlay_preview),
        "boxes": boxes_payload,
    }
