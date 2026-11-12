"""Rerun the existing E06 gate locally; this does not exercise DeepWorks."""

import copy
import hashlib
import json
import platform
import subprocess
import sys
from datetime import datetime, timezone, timedelta
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
CANDIDATE = ROOT / "experiments/e06/candidate.json"
VALIDATOR = ROOT / "experiments/e06/validate_candidate.py"
FIXTURE = ROOT / "data/synthetic-evidence-e06.md"
OUT = ROOT / "reports/e06-local-recheck-2026-11-12"


def main():
    OUT.mkdir(exist_ok=True)
    candidate = json.loads(CANDIDATE.read_text(encoding="utf-8-sig"))
    bad_quote = copy.deepcopy(candidate)
    count = next(r for r in bad_quote["records"] if r["id"] == "kits_received_count")
    next(s for s in count["sources"] if s["source_id"] == "R5-L1")["quote"] = (
        "D 称在 09:15 收到 5 套物资。唯一来源为 R4-L1。"
    )
    bad_partition = copy.deepcopy(candidate)
    bad_partition["config_record_ids"].append("kits_received_count")
    bad_confirmation = copy.deepcopy(candidate)
    count = next(r for r in bad_confirmation["records"] if r["id"] == "kits_received_count")
    count.update(status="CONFIRMED", value=5)
    bad_confirmation["config_record_ids"].append("kits_received_count")
    bad_confirmation["review_record_ids"].remove("kits_received_count")
    cases = [
        ("original", candidate, 0),
        ("nonliteral_quote", bad_quote, 1),
        ("unknown_admitted", bad_partition, 1),
        ("false_confirmation", bad_confirmation, 1),
    ]
    results = []
    for name, obj, expected in cases:
        path = OUT / (name + ".json")
        # Preserve the exact original bytes for the baseline.
        path.write_bytes(CANDIDATE.read_bytes() if name == "original" else
                         (json.dumps(obj, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))
        proc = subprocess.run(
            [sys.executable, str(VALIDATOR), str(path)], cwd=ROOT,
            capture_output=True, encoding="utf-8", timeout=30,
        )
        passed = proc.returncode == expected
        if expected == 0:
            passed = passed and json.loads(proc.stdout) == {
                "door_opened_at": "09:12", "pickup_deadline": "10:30"
            } and not proc.stderr
        else:
            passed = passed and not proc.stdout and proc.stderr.startswith("REJECTED:")
        results.append(dict(case=name, command=[sys.executable, str(VALIDATOR), str(path)],
                            input_sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
                            exit_code=proc.returncode, stdout=proc.stdout,
                            stderr=proc.stderr, passed=passed))
    report = dict(
        recorded_at=datetime.now(timezone(timedelta(hours=8))).isoformat(),
        executor="Codex local Python; not DeepWorks", python=platform.python_version(),
        scope="E06 fixture-specific regression; no accuracy or simulation claims",
        hashes={str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest()
                for p in (CANDIDATE, VALIDATOR, FIXTURE, Path(__file__))},
        results=results, all_passed=all(r["passed"] for r in results),
    )
    (OUT / "results.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(json.dumps({"all_passed": report["all_passed"], "report": str(OUT / "results.json")}))
    return 0 if report["all_passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
