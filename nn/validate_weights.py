"""Check that a checkpoint is an R3D-18 emergency model."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import torch

from r3d18_runtime import LABELS


def fail(message: str) -> None:
    print(json.dumps({"ok": False, "error": message}, ensure_ascii=False), flush=True)
    raise SystemExit(1)


def main() -> None:
    if len(sys.argv) < 2:
        fail("Не указан файл модели")
    path = Path(sys.argv[1])
    if not path.is_file():
        fail("Файл модели не найден")
    try:
        checkpoint = torch.load(path, map_location="cpu", weights_only=True)
    except Exception as exc:  # noqa: BLE001
        fail(f"Не удалось прочитать чекпоинт: {exc}")
    if not isinstance(checkpoint, dict):
        fail("Ожидается чекпоинт R3D-18 с полями model и classes")
    classes = tuple(checkpoint.get("classes") or ())
    if classes != LABELS:
        fail("Модель должна распознавать классы fight, fall, fire и normal")
    state = checkpoint.get("model")
    if not isinstance(state, dict) or "fc.weight" not in state or "fc.bias" not in state:
        fail("В файле нет весов классификатора R3D-18")
    weight = state["fc.weight"]
    if getattr(weight, "shape", None) is None or int(weight.shape[0]) != len(LABELS):
        fail("Выходной слой модели не совпадает с классами распознавания")
    print(json.dumps({"ok": True, "classes": list(classes)}, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
