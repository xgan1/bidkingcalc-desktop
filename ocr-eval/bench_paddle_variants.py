import json
import os
import re
import statistics
import time
from pathlib import Path
from typing import Any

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

VARIANTS: list[dict[str, Any]] = [
    {
        "name": "baseline_server_det_orientation",
        "text_detection_model_name": "PP-OCRv5_server_det",
        "use_textline_orientation": True,
    },
    {
        "name": "server_det_no_orientation",
        "text_detection_model_name": "PP-OCRv5_server_det",
        "use_textline_orientation": False,
    },
    {
        "name": "mobile_det_orientation",
        "text_detection_model_name": "PP-OCRv5_mobile_det",
        "use_textline_orientation": True,
    },
    {
        "name": "mobile_det_no_orientation",
        "text_detection_model_name": "PP-OCRv5_mobile_det",
        "use_textline_orientation": False,
    },
    {
        "name": "mobile_det_no_orientation_limit_960",
        "text_detection_model_name": "PP-OCRv5_mobile_det",
        "use_textline_orientation": False,
        "text_det_limit_type": "max",
        "text_det_limit_side_len": 960,
    },
]


def normalize_text(text: str) -> str:
    text = text.replace("\u3000", "").replace("．", ".")
    text = re.sub(r"[０-９]", lambda m: chr(ord(m.group(0)) - 0xFEE0), text)
    text = re.sub(r"[\s\r\n\t]+", "", text)
    return re.sub(r"[：:｜|「」\"'【】\[\]◇<>、，。；…·•]", "", text)


def extract_texts(value: Any) -> list[str]:
    texts: list[str] = []
    if value is None:
        return texts
    if isinstance(value, dict):
        rec_texts = value.get("rec_texts")
        if isinstance(rec_texts, list):
            texts.extend(str(item) for item in rec_texts)
        for child in value.values():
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


def score(expected: dict[str, str], actual: dict[str, str]) -> tuple[int, int, int]:
    found = 0
    correct = 0
    for key, expected_value in expected.items():
        actual_value = actual.get(key)
        if actual_value is not None:
            found += 1
        if actual_value == expected_value:
            correct += 1
    return len(expected), found, correct


def run_variant(variant: dict[str, Any], cases: list[dict[str, Any]]) -> dict[str, Any]:
    kwargs = {
        "text_recognition_model_name": "PP-OCRv5_mobile_rec",
        "text_detection_model_name": variant["text_detection_model_name"],
        "use_doc_orientation_classify": False,
        "use_doc_unwarping": False,
        "use_textline_orientation": variant["use_textline_orientation"],
        "device": "cpu",
    }
    if "text_det_limit_type" in variant:
        kwargs["text_det_limit_type"] = variant["text_det_limit_type"]
    if "text_det_limit_side_len" in variant:
        kwargs["text_det_limit_side_len"] = variant["text_det_limit_side_len"]

    init_start = time.perf_counter()
    ocr = PaddleOCR(**kwargs)
    init_seconds = time.perf_counter() - init_start

    results = []
    for case in cases:
        start = time.perf_counter()
        prediction = ocr.predict(input=case["image"])
        elapsed = time.perf_counter() - start
        text = "\n".join(extract_texts(prediction))
        actual = extract_facts(text)
        total, found, correct = score(case["facts"], actual)
        results.append(
            {
                "id": case["id"],
                "elapsedSeconds": elapsed,
                "total": total,
                "found": found,
                "correct": correct,
                "actual": actual,
                "text": text,
            }
        )

    warm_times = [item["elapsedSeconds"] for item in results]
    facts_total = sum(item["total"] for item in results)
    facts_found = sum(item["found"] for item in results)
    facts_correct = sum(item["correct"] for item in results)
    summary = {
        "name": variant["name"],
        "initSeconds": init_seconds,
        "factsTotal": facts_total,
        "factsFound": facts_found,
        "factsCorrect": facts_correct,
        "accuracy": facts_correct / facts_total,
        "avgSeconds": statistics.mean(warm_times),
        "medianSeconds": statistics.median(warm_times),
        "minSeconds": min(warm_times),
        "maxSeconds": max(warm_times),
    }
    return {"variant": variant, "summary": summary, "results": results}


def main() -> None:
    RESULTS_DIR.mkdir(exist_ok=True)
    cases = json.loads(GROUND_TRUTH.read_text(encoding="utf-8"))
    all_results = []
    for variant in VARIANTS:
        result = run_variant(variant, cases)
        all_results.append(result)
        s = result["summary"]
        print(
            f"{s['name']}: {s['factsCorrect']}/{s['factsTotal']} correct, "
            f"avg={s['avgSeconds']:.3f}s, median={s['medianSeconds']:.3f}s, "
            f"init={s['initSeconds']:.3f}s"
        )

    output_path = RESULTS_DIR / f"paddle_variants_{int(time.time())}.json"
    output_path.write_text(json.dumps(all_results, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Wrote {output_path}")


if __name__ == "__main__":
    main()
