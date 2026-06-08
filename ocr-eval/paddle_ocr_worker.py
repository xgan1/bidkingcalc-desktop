import json
import os
import sys
import time
from typing import Any

# Keep this in sync with the eval scripts. The default Paddle CPU acceleration
# path currently fails on this Windows setup for PP-OCRv5 detection.
os.environ.setdefault("PADDLE_PDX_ENABLE_MKLDNN_BYDEFAULT", "False")
os.environ.setdefault("PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK", "True")

from paddleocr import PaddleOCR


MODELS: dict[str, PaddleOCR] = {}
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stdin, "reconfigure"):
    sys.stdin.reconfigure(encoding="utf-8")


def extract_rec_texts(value: Any) -> list[str]:
    texts: list[str] = []
    if value is None:
        return texts
    if isinstance(value, dict):
        rec_texts = value.get("rec_texts")
        if isinstance(rec_texts, list):
            texts.extend(str(item) for item in rec_texts)
        for child in value.values():
            texts.extend(extract_rec_texts(child))
        return texts
    if isinstance(value, (list, tuple)):
        for child in value:
            texts.extend(extract_rec_texts(child))
        return texts
    if hasattr(value, "json"):
        json_value = value.json
        if callable(json_value):
            json_value = json_value()
        return extract_rec_texts(json_value)
    if hasattr(value, "to_dict"):
        return extract_rec_texts(value.to_dict())
    return texts


def get_ocr(model_name: str) -> tuple[PaddleOCR, float, bool]:
    existing = MODELS.get(model_name)
    if existing is not None:
        return existing, 0.0, False

    kwargs: dict[str, Any] = {
        "text_recognition_model_name": model_name,
        "use_doc_orientation_classify": False,
        "use_doc_unwarping": False,
        "use_textline_orientation": True,
        "device": "cpu",
    }
    if model_name == "PP-OCRv5_mobile_rec":
        kwargs.update(
            {
                "text_detection_model_name": "PP-OCRv5_mobile_det",
                "use_textline_orientation": False,
                "text_det_limit_type": "max",
                "text_det_limit_side_len": 960,
            }
        )

    start = time.perf_counter()
    ocr = PaddleOCR(**kwargs)
    init_seconds = time.perf_counter() - start
    MODELS[model_name] = ocr
    return ocr, init_seconds, True


def handle(req: dict[str, Any]) -> dict[str, Any]:
    req_id = req.get("id")
    model_name = str(req["model"])
    image_path = str(req["image"])

    ocr, init_seconds, initialized = get_ocr(model_name)
    start = time.perf_counter()
    prediction = ocr.predict(input=image_path)
    elapsed_seconds = time.perf_counter() - start
    texts = extract_rec_texts(prediction)
    return {
        "id": req_id,
        "ok": True,
        "model": model_name,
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
    emit({"ok": True, "event": "ready"})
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
