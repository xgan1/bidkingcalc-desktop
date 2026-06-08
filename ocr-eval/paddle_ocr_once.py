import argparse
import json
import os
import time
from pathlib import Path
from typing import Any

# Keep this in sync with the eval script. The default Paddle CPU acceleration
# path currently fails on this Windows setup for PP-OCRv5 detection.
os.environ.setdefault("PADDLE_PDX_ENABLE_MKLDNN_BYDEFAULT", "False")
os.environ.setdefault("PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK", "True")

from paddleocr import PaddleOCR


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


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--image", required=True)
    parser.add_argument("--model", required=True, choices=["PP-OCRv5_mobile_rec", "PP-OCRv5_server_rec"])
    parser.add_argument("--out", required=True)
    args = parser.parse_args()

    start = time.perf_counter()
    kwargs: dict[str, Any] = {
        "text_recognition_model_name": args.model,
        "use_doc_orientation_classify": False,
        "use_doc_unwarping": False,
        "use_textline_orientation": True,
        "device": "cpu",
    }
    if args.model == "PP-OCRv5_mobile_rec":
        kwargs.update(
            {
                "text_detection_model_name": "PP-OCRv5_mobile_det",
                "use_textline_orientation": False,
                "text_det_limit_type": "max",
                "text_det_limit_side_len": 960,
            }
        )
    ocr = PaddleOCR(**kwargs)
    init_seconds = time.perf_counter() - start

    start = time.perf_counter()
    prediction = ocr.predict(input=args.image)
    elapsed_seconds = time.perf_counter() - start

    texts = extract_rec_texts(prediction)
    payload = {
        "model": args.model,
        "initSeconds": init_seconds,
        "elapsedSeconds": elapsed_seconds,
        "text": "\n".join(texts),
        "texts": texts,
    }
    Path(args.out).write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    main()
