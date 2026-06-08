import argparse
import json
import os
import re
import statistics
import time
from pathlib import Path
from typing import Any

# Paddle 3.3.1 on this Windows CPU hits a oneDNN/MKLDNN runtime path error
# with PP-OCRv5 detection. Disable it so the eval remains reproducible.
os.environ.setdefault("PADDLE_PDX_ENABLE_MKLDNN_BYDEFAULT", "False")
os.environ.setdefault("PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK", "True")

from paddleocr import PaddleOCR


ROOT = Path(__file__).resolve().parent
GROUND_TRUTH = ROOT / "ground_truth.json"
RESULTS_DIR = ROOT / "results"

FACT_PATTERNS: dict[str, list[str]] = {
    "totalItems": [r"总藏品数量为?(\d+)件?"],
    "wgAvg": [r"白色和绿色品质藏品平均占位约?(\d+(?:\.\d+)?)格?"],
    "orangeAvg": [r"橙色品质藏品平均格数约为?(\d+(?:\.\d+)?)格?"],
    "blueCount": [r"蓝色品质藏品的?总数量为?(\d+)"],
    "purpleAvgValue": [r"紫色品质藏品的?平均价值约为?(\d+(?:\.\d+)?)"],
    "purpleAvg": [r"紫色品质藏品平均格数约为?(\d+(?:\.\d+)?)格?"],
    "wgSlots": [r"白色和绿色品质藏品总占位数为?(\d+)格?"],
    "collectionTotalGridSlots": [r"所有藏品总占用的?格子数量为?(\d+)格?"],
    "randomAvgValue": [r"随机选择的?9件藏品平均价值约为?(\d+(?:\.\d+)?)"],
    "goldFixedCount": [r"金色品质道具(\d+)件?"],
}


def normalize_text(text: str) -> str:
    text = text.replace("\u3000", "").replace("．", ".")
    text = re.sub(r"[０-９]", lambda m: chr(ord(m.group(0)) - 0xFEE0), text)
    text = re.sub(r"[\s\r\n\t]+", "", text)
    text = re.sub(r"[：:｜|「」\"'【】\[\]◇<>、，。；…·•]", "", text)
    return text


def extract_texts(value: Any) -> list[str]:
    texts: list[str] = []
    if value is None:
        return texts
    if isinstance(value, str):
        return [value]
    if isinstance(value, dict):
        for key, child in value.items():
            if key in {"rec_text", "recText", "text", "transcription"} and isinstance(child, str):
                texts.append(child)
            else:
                texts.extend(extract_texts(child))
        return texts
    if isinstance(value, (list, tuple)):
        for child in value:
            texts.extend(extract_texts(child))
        return texts
    if hasattr(value, "json"):
        json_value = value.json
        if callable(json_value):
            json_value = json_value()
        return extract_texts(json_value)
    if hasattr(value, "to_dict"):
        return extract_texts(value.to_dict())
    return texts


def extract_payload(value: Any) -> Any:
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    if isinstance(value, dict):
        return {k: extract_payload(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [extract_payload(v) for v in value]
    if hasattr(value, "json"):
        json_value = value.json
        if callable(json_value):
            json_value = json_value()
        return extract_payload(json_value)
    if hasattr(value, "to_dict"):
        return extract_payload(value.to_dict())
    return repr(value)


def extract_facts(text: str) -> dict[str, str]:
    compact = normalize_text(text)
    facts: dict[str, str] = {}
    for key, patterns in FACT_PATTERNS.items():
        for pattern in patterns:
            matches = re.findall(pattern, compact)
            if matches:
                facts[key] = matches[-1]
                break
    return facts


def score_facts(expected: dict[str, str], actual: dict[str, str]) -> dict[str, Any]:
    details = {}
    correct = 0
    found = 0
    for key, expected_value in expected.items():
        actual_value = actual.get(key)
        if actual_value is not None:
            found += 1
        ok = actual_value == expected_value
        if ok:
            correct += 1
        details[key] = {
            "expected": expected_value,
            "actual": actual_value,
            "ok": ok,
        }
    total = len(expected)
    return {
        "total": total,
        "found": found,
        "correct": correct,
        "recall": found / total if total else 1.0,
        "accuracy": correct / total if total else 1.0,
        "details": details,
    }


def build_ocr(model_name: str) -> PaddleOCR:
    return PaddleOCR(
        text_recognition_model_name=model_name,
        use_doc_orientation_classify=False,
        use_doc_unwarping=False,
        use_textline_orientation=True,
        device="cpu",
    )


def run_model(model_name: str, cases: list[dict[str, Any]]) -> dict[str, Any]:
    start = time.perf_counter()
    ocr = build_ocr(model_name)
    init_seconds = time.perf_counter() - start

    case_results = []
    for case in cases:
        image_path = case["image"]
        start = time.perf_counter()
        prediction = ocr.predict(input=image_path)
        elapsed = time.perf_counter() - start

        texts = extract_texts(prediction)
        text = "\n".join(texts)
        actual = extract_facts(text)
        score = score_facts(case["facts"], actual)
        case_results.append(
            {
                "id": case["id"],
                "image": image_path,
                "elapsed_seconds": elapsed,
                "texts": texts,
                "text": text,
                "actual": actual,
                "expected": case["facts"],
                "score": score,
                "payload": extract_payload(prediction),
            }
        )

    warm_times = [item["elapsed_seconds"] for item in case_results]
    total = sum(item["score"]["total"] for item in case_results)
    found = sum(item["score"]["found"] for item in case_results)
    correct = sum(item["score"]["correct"] for item in case_results)
    return {
        "model": model_name,
        "init_seconds": init_seconds,
        "case_results": case_results,
        "summary": {
            "cases": len(case_results),
            "facts_total": total,
            "facts_found": found,
            "facts_correct": correct,
            "recall": found / total if total else 1.0,
            "accuracy": correct / total if total else 1.0,
            "avg_elapsed_seconds": statistics.mean(warm_times) if warm_times else 0,
            "median_elapsed_seconds": statistics.median(warm_times) if warm_times else 0,
            "min_elapsed_seconds": min(warm_times) if warm_times else 0,
            "max_elapsed_seconds": max(warm_times) if warm_times else 0,
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--models",
        nargs="+",
        default=["PP-OCRv5_mobile_rec", "PP-OCRv5_server_rec"],
    )
    args = parser.parse_args()

    RESULTS_DIR.mkdir(exist_ok=True)
    cases = json.loads(GROUND_TRUTH.read_text(encoding="utf-8"))
    all_results = [run_model(model, cases) for model in args.models]

    output_path = RESULTS_DIR / f"paddle_eval_{int(time.time())}.json"
    output_path.write_text(json.dumps(all_results, ensure_ascii=False, indent=2), encoding="utf-8")

    for result in all_results:
        summary = result["summary"]
        print(f"\n{result['model']}")
        print(f"init_seconds={result['init_seconds']:.3f}")
        print(
            "facts="
            f"{summary['facts_correct']}/{summary['facts_total']} correct, "
            f"{summary['facts_found']}/{summary['facts_total']} found"
        )
        print(
            "elapsed_seconds="
            f"avg {summary['avg_elapsed_seconds']:.3f}, "
            f"median {summary['median_elapsed_seconds']:.3f}, "
            f"min {summary['min_elapsed_seconds']:.3f}, "
            f"max {summary['max_elapsed_seconds']:.3f}"
        )
        for case in result["case_results"]:
            score = case["score"]
            print(
                f"  {case['id']}: "
                f"{score['correct']}/{score['total']} correct, "
                f"{score['found']}/{score['total']} found, "
                f"{case['elapsed_seconds']:.3f}s"
            )
    print(f"\nWrote {output_path}")


if __name__ == "__main__":
    main()
