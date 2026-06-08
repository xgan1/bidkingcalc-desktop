import json
import os
import re
import statistics
import subprocess
import sys
import time
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parent
PYTHON = ROOT.parent / ".venv-ocr-eval" / "Scripts" / "python.exe"
WORKER = ROOT / "paddle_ocr_worker.py"
GROUND_TRUTH = ROOT / "ground_truth.json"
RESULTS_DIR = ROOT / "results"
MODEL = "PP-OCRv5_mobile_rec"
PREFIX = "BIDKINGOCR "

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
    return re.sub(r"[：:｜|「」\"'【】\[\]◇<>、，。；…·•]", "", text)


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


def read_response(proc: subprocess.Popen[str]) -> dict[str, Any]:
    assert proc.stdout is not None
    while True:
        line = proc.stdout.readline()
        if line == "":
            raise RuntimeError("worker exited before response")
        line = line.strip()
        if line.startswith(PREFIX):
            return json.loads(line[len(PREFIX) :])


def send(proc: subprocess.Popen[str], payload: dict[str, Any]) -> dict[str, Any]:
    assert proc.stdin is not None
    proc.stdin.write(json.dumps(payload, ensure_ascii=False) + "\n")
    proc.stdin.flush()
    return read_response(proc)


def main() -> None:
    RESULTS_DIR.mkdir(exist_ok=True)
    cases = json.loads(GROUND_TRUTH.read_text(encoding="utf-8"))
    proc = subprocess.Popen(
        [str(PYTHON), str(WORKER)],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        env={**os.environ, "PYTHONIOENCODING": "utf-8"},
    )
    try:
        ready = read_response(proc)
        if not ready.get("ok"):
            raise RuntimeError(f"worker not ready: {ready}")

        results = []
        wall_start = time.perf_counter()
        for i, case in enumerate(cases, start=1):
            response = send(proc, {"id": case["id"], "model": MODEL, "image": case["image"]})
            if not response.get("ok"):
                raise RuntimeError(str(response))
            actual = extract_facts(response["text"])
            total, found, correct = score(case["facts"], actual)
            results.append(
                {
                    "id": case["id"],
                    "initialized": response["initialized"],
                    "initSeconds": response["initSeconds"],
                    "elapsedSeconds": response["elapsedSeconds"],
                    "total": total,
                    "found": found,
                    "correct": correct,
                    "actual": actual,
                    "text": response["text"],
                }
            )
            print(
                f"{i}. {case['id']}: {correct}/{total} correct, "
                f"{found}/{total} found, "
                f"init={response['initSeconds']:.3f}s, "
                f"ocr={response['elapsedSeconds']:.3f}s"
            )
        wall_seconds = time.perf_counter() - wall_start
    finally:
        try:
            send(proc, {"cmd": "shutdown"})
        except Exception:
            pass
        proc.kill()

    warm_times = [r["elapsedSeconds"] for r in results[1:]]
    all_times = [r["elapsedSeconds"] for r in results]
    summary = {
        "model": MODEL,
        "cases": len(results),
        "factsTotal": sum(r["total"] for r in results),
        "factsFound": sum(r["found"] for r in results),
        "factsCorrect": sum(r["correct"] for r in results),
        "firstInitSeconds": results[0]["initSeconds"],
        "firstOcrSeconds": results[0]["elapsedSeconds"],
        "avgAllOcrSeconds": statistics.mean(all_times),
        "avgWarmOcrSeconds": statistics.mean(warm_times),
        "medianWarmOcrSeconds": statistics.median(warm_times),
        "minWarmOcrSeconds": min(warm_times),
        "maxWarmOcrSeconds": max(warm_times),
        "wallSeconds": wall_seconds,
    }
    output = {"summary": summary, "results": results}
    output_path = RESULTS_DIR / f"paddle_worker_bench_{int(time.time())}.json"
    output_path.write_text(json.dumps(output, ensure_ascii=False, indent=2), encoding="utf-8")

    print("\nSummary")
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    print(f"Wrote {output_path}")


if __name__ == "__main__":
    main()
