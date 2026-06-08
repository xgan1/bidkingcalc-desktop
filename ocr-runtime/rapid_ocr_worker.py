"""RapidOCR (ONNX) worker — 与 paddle_ocr_worker.py 相同的 stdin/stdout 协议。"""

from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path
from typing import Any

# 打包后模型缓存到安装目录旁，避免写用户目录时权限问题。
if getattr(sys, "frozen", False):
    os.environ.setdefault(
        "RAPIDOCR_MODEL_DIR",
        str(Path(sys.executable).resolve().parent / "models"),
    )

from rapidocr import EngineType, LangDet, LangRec, ModelType, OCRVersion, RapidOCR

ENGINE: RapidOCR | None = None

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stdin, "reconfigure"):
    sys.stdin.reconfigure(encoding="utf-8")


def get_engine() -> tuple[RapidOCR, float, bool]:
    global ENGINE
    if ENGINE is not None:
        return ENGINE, 0.0, False

    start = time.perf_counter()
    ENGINE = RapidOCR(
        params={
            "Det.engine_type": EngineType.ONNXRUNTIME,
            "Det.lang_type": LangDet.CH,
            "Det.model_type": ModelType.MOBILE,
            "Det.ocr_version": OCRVersion.PPOCRV5,
            "Rec.engine_type": EngineType.ONNXRUNTIME,
            "Rec.lang_type": LangRec.CH,
            "Rec.model_type": ModelType.MOBILE,
            "Rec.ocr_version": OCRVersion.PPOCRV5,
            # 与桌面版 Paddle mobile 配置一致：不做角度分类。
            "Cls.enable": False,
        }
    )
    init_seconds = time.perf_counter() - start
    return ENGINE, init_seconds, True


def extract_texts(result: Any) -> list[str]:
    if result is None:
        return []
    texts = getattr(result, "txts", None)
    if texts is None and isinstance(result, (list, tuple)) and len(result) >= 1:
        texts = result[0]
    if texts is None:
        return []
    return [str(item) for item in texts if str(item).strip()]


def handle(req: dict[str, Any]) -> dict[str, Any]:
    req_id = req.get("id")
    image_path = str(req["image"])
    engine, init_seconds, initialized = get_engine()
    start = time.perf_counter()
    result = engine(image_path)
    elapsed_seconds = time.perf_counter() - start
    texts = extract_texts(result)
    return {
        "id": req_id,
        "ok": True,
        "engine": "rapidocr-onnx",
        "initialized": initialized,
        "initSeconds": init_seconds,
        "elapsedSeconds": elapsed_seconds,
        "text": "\n".join(texts),
        "texts": texts,
    }


def emit(payload: dict[str, Any]) -> None:
    sys.stdout.write("BIDKINGOCR " + json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def main() -> None:
    emit({"ok": True, "event": "ready", "engine": "rapidocr-onnx"})
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
            if req.get("cmd") == "shutdown":
                emit({"id": req.get("id"), "ok": True, "event": "shutdown"})
                return
            emit(handle(req))
        except Exception as exc:
            emit({"ok": False, "error": str(exc)})


if __name__ == "__main__":
    main()
