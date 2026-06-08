"""Batch RapidOCR worker + stdout for manual diff."""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WORKER = ROOT / "ocr-runtime" / "dist" / "bidking-ocr-worker" / "bidking-ocr-worker.exe"

CASES = [
    {
        "id": "img1-gold-slots",
        "path": r"C:\Users\Tom\.cursor\projects\e-proj-bitking\assets\c__Users_Tom_AppData_Roaming_Cursor_User_workspaceStorage_b354b40a99499da56c7fe65eabf7b422_images______2026-05-28_180209-660e13e3-1065-4ac2-8d19-2c038c6d37f9.png",
        "expect": {"orangeTotalSlots": "13"},
    },
    {
        "id": "img2-full33",
        "path": r"C:\Users\Tom\.cursor\projects\e-proj-bitking\assets\c__Users_Tom_AppData_Roaming_Cursor_User_workspaceStorage_b354b40a99499da56c7fe65eabf7b422_images______2026-05-28_164618-a7991056-e733-4c9e-9a60-54a87e2e4efc.png",
        "expect": {
            "totalItems": "33",
            "wgAvg": "1.83",
            "orangeAvg": "4.75",
            "blueCount": "12",
            "purpleAvg": "3",
            "wgSlots": "11",
        },
    },
    {
        "id": "img3-round3",
        "path": r"C:\Users\Tom\.cursor\projects\e-proj-bitking\assets\c__Users_Tom_AppData_Roaming_Cursor_User_workspaceStorage_b354b40a99499da56c7fe65eabf7b422_images______2026-05-28_161938-b5dfcac5-4ccb-4212-8696-c93e8e296ec7.png",
        "expect": {
            "totalItems": "29",
            "wgAvg": "2.88",
            "orangeAvg": "1.75",
            "blueCount": "7",
            "orangeFixedCount": "4",
            "purpleAvg": "2.57",
            "wgSlots": "26",
        },
    },
    {
        "id": "img4-round2",
        "path": r"C:\Users\Tom\.cursor\projects\e-proj-bitking\assets\c__Users_Tom_AppData_Roaming_Cursor_User_workspaceStorage_b354b40a99499da56c7fe65eabf7b422_images______2026-05-28_153551-433f323c-4a67-4290-bd9c-b048033a7cf5.png",
        "expect": {
            "orangeAvgValue": "25226.5",
            "totalItems": "44",
            "wgAvg": "2.2",
            "orangeAvg": "3.25",
            "blueCount": "13",
        },
    },
    {
        "id": "img5-round1",
        "path": r"C:\Users\Tom\.cursor\projects\e-proj-bitking\assets\c__Users_Tom_AppData_Roaming_Cursor_User_workspaceStorage_b354b40a99499da56c7fe65eabf7b422_images______2026-05-28_122957-5257c731-cb0c-488b-9bb0-f1f3eb7d31e5.png",
        "expect": {
            "totalItems": "40",
            "wgAvg": "1.57",
        },
    },
]


def run_worker(image: str, case_id: str) -> dict:
    proc = subprocess.run(
        [str(WORKER)],
        input=json.dumps({"id": case_id, "image": image}, ensure_ascii=False) + "\n",
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=120,
    )
    last: dict | None = None
    for line in proc.stdout.splitlines():
        if not line.startswith("BIDKINGOCR "):
            continue
        try:
            payload = json.loads(line[len("BIDKINGOCR ") :])
        except json.JSONDecodeError:
            continue
        if payload.get("event") in {"ready", "shutdown"}:
            continue
        if payload.get("id") == case_id:
            last = payload
    if last is not None:
        return last
    raise RuntimeError(f"no BIDKINGOCR response for {case_id}: {proc.stdout!r} {proc.stderr!r}")


def main() -> int:
    if not WORKER.is_file():
        print(f"worker missing: {WORKER}", file=sys.stderr)
        return 1

    out_dir = Path(__file__).parent / "results"
    out_dir.mkdir(exist_ok=True)
    report = []

    for case in CASES:
        resp = run_worker(case["path"], case["id"])
        report.append(
            {
                "id": case["id"],
                "expect": case["expect"],
                "elapsedSeconds": resp.get("elapsedSeconds"),
                "initSeconds": resp.get("initSeconds"),
                "text": resp.get("text", ""),
                "texts": resp.get("texts", []),
            }
        )

    out_file = out_dir / "rapid_batch_latest.json"
    out_file.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
