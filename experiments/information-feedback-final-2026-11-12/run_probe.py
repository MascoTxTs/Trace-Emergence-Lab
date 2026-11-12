"""資訊取得正回饋 12 人技術探針驅動器（experiments/information-feedback-probe-2026-11-12）。

由 DeepWorks 於 2026-11-12 運行，只寫本目錄，不改 src/tests/docs，不覆寫舊結果。
職責：

1. 用既有 Python 以 UTF-8 輸出環境跑完整 unittest discovery，保存命令、真實退出碼
   與原始 stdout/stderr 位元組。
2. 真實執行 12 人 seed0 的 beta=0 與 beta=1 各一次（N=12、10 輪、q=0.8），並各自
   回放一次（同參數重跑，斷言結果 dict 完全相等）。
3. 保存 beta0.trace.json / beta1.trace.json（不含時間戳、可回放）、summary.json 與
   manifest.json（命令、實際退出碼、原始 UTF8 stdout/stderr、源碼及材料 hash、
   參數與技術探針標記、斷言明細）。
4. 總返回碼取決於斷言：全部通過返回 0，任一失敗返回 1。兩組結果相同、零效果、
   反向或選錯都原樣記錄，不因此判定成敗。

邊界：這是技術探針，不是科學結果、現實渠道證據或最終 100+ 規模實驗；E06 後端仍
專用，本原型未接任何新場景准入器。
"""

import hashlib
import json
import math
import os
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

ACCEPT = Path(__file__).resolve().parent
ROOT = ACCEPT.parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src import information_feedback as fb  # noqa: E402

MATERIAL = ROOT / "data" / "drafts" / "venue-hidden-profile-v0.1.md"
SOURCE_FILES = {
    "src/information_feedback.py": ROOT / "src" / "information_feedback.py",
    "tests/test_information_feedback.py": ROOT / "tests" / "test_information_feedback.py",
    "tests/test_feedback_boundaries.py": ROOT / "tests" / "test_feedback_boundaries.py",
}

PARAMS = {"N": 12, "rounds": 10, "seed": 0, "q": 0.8}

CHECKS = []
FAILED = []


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def check(name: str, condition: bool, detail: str = "") -> bool:
    ok = bool(condition)
    CHECKS.append({"name": name, "ok": ok, "detail": detail})
    if not ok:
        FAILED.append(name)
    return ok


def main() -> int:
    env = dict(os.environ)
    env["PYTHONUTF8"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"

    # ---- 1) unittest ----
    ut_cmd = [sys.executable, "-m", "unittest", "discover", "-s", "tests", "-t", ".", "-v"]
    ut = subprocess.run(ut_cmd, cwd=str(ROOT), capture_output=True, timeout=600, env=env)
    (ACCEPT / "unittest.stdout.log").write_bytes(ut.stdout)
    (ACCEPT / "unittest.stderr.log").write_bytes(ut.stderr)
    check("unittest.exit_code_zero", ut.returncode == 0,
          "exit code: %r" % ut.returncode)

    sources_before = {rel: sha256_file(path) for rel, path in SOURCE_FILES.items()}
    material_before = sha256_file(MATERIAL)

    # ---- 2) 真實執行 beta0/beta1 各一次 + 各回放一次 ----
    runs = {}
    for beta in (0.0, 1.0):
        label = "beta%g" % beta
        start = time.monotonic()
        run = fb.run_simulation(N=PARAMS["N"], rounds=PARAMS["rounds"], seed=PARAMS["seed"],
                                beta=beta, q=PARAMS["q"])
        duration = round(time.monotonic() - start, 3)
        runs[beta] = {"result": run, "duration_seconds": duration}
        check("run.%s.ok" % label, run["schema"] == fb.TRACE_SCHEMA)

        start_r = time.monotonic()
        replay = fb.run_simulation(N=PARAMS["N"], rounds=PARAMS["rounds"], seed=PARAMS["seed"],
                                   beta=beta, q=PARAMS["q"])
        replay_duration = round(time.monotonic() - start_r, 3)
        check("replay.%s.equal" % label, replay == run,
              "replay duration %.3fs vs run %.3fs" % (replay_duration, duration))

    # ---- 3) 結構與機制斷言（真實 trace 逐條核對） ----
    for beta in (0.0, 1.0):
        label = "beta%g" % beta
        run = runs[beta]["result"]
        check("trace.%s.ten_rounds" % label, len(run["rounds"]) == 10)
        check("trace.%s.params" % label,
              run["parameters"] == {"N": 12, "rounds": 10, "seed": 0, "beta": beta,
                                    "q": 0.8, "test_profile": None},
              json.dumps(run["parameters"], ensure_ascii=False))
        twelve_each = all(len(rt["messages"]) == 12 for rt in run["rounds"])
        check("trace.%s.twelve_messages_each_round" % label, twelve_each)

        self_message = 0
        leak = 0
        subset_violations = 0
        prev = run["t0"]["states"]
        for rt in run["rounds"]:
            for message in rt["messages"]:
                if message["sender"] == message["receiver"]:
                    self_message += 1
                if message["clue_id"] not in set(prev[message["sender"]]["K"]):
                    leak += 1
            for role in run["role_ids"]:
                state = rt["states"][role]
                if not set(state["B"]).issubset(set(state["K"])):
                    subset_violations += 1
            prev = rt["states"]
        check("trace.%s.no_self_messages" % label, self_message == 0, str(self_message))
        check("trace.%s.no_round_start_leak" % label, leak == 0, str(leak))
        check("trace.%s.B_subset_K_everywhere" % label, subset_violations == 0, str(subset_violations))

        first_round = run["rounds"][0]["messages"]
        uniform = all(abs(m["p_selected"] - 1.0 / 11.0) < 1e-12 for m in first_round)
        check("trace.%s.first_round_p_uniform" % label, uniform,
              "首輪 k 全為 4，機率應為 1/11")

    # ---- 4) 材料與源碼未變 ----
    sources_after = {rel: sha256_file(path) for rel, path in SOURCE_FILES.items()}
    check("sources_unchanged", sources_before == sources_after)
    check("material_unchanged", material_before == sha256_file(MATERIAL))
    check("trace.material_sha256_matches",
          runs[0.0]["result"]["materials"]["sha256"] == material_before
          and runs[1.0]["result"]["materials"]["sha256"] == material_before)

    # ---- 5) 保存 trace / summary / manifest ----
    for beta in (0.0, 1.0):
        label = "beta%g" % beta
        (ACCEPT / ("%s.trace.json" % label)).write_text(
            json.dumps(runs[beta]["result"], ensure_ascii=False, indent=1) + "\n",
            encoding="utf-8")

    summary = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "technical_probe": True,
        "parameters": dict(PARAMS, betas=[0.0, 1.0]),
        "material_sha256": material_before,
        "conditions": {},
        "disclaimer": (
            "technical probe only (12 people, seed 0): not scientific results, not "
            "real-world channel evidence, not a final 100+ participant experiment; "
            "E06 backend remains specialized and this prototype is not wired into any "
            "new-scenario gate."
        ),
    }
    for beta in (0.0, 1.0):
        label = "beta%g" % beta
        run = runs[beta]["result"]
        trajectory = []
        trajectory.append({**run["t0"]["aggregates"]})
        for rt in run["rounds"]:
            trajectory.append(rt["aggregates"])
        final_b = sorted([run["rounds"][-1]["states"][r]["b"] for r in run["role_ids"]])
        summary["conditions"][label] = {
            "final_choice": run["final"]["choice"],
            "loss": run["final"]["loss"],
            "plurality": run["final"]["plurality"],
            "duration_seconds": runs[beta]["duration_seconds"],
            "aggregates_by_round": trajectory,
            "final_b_values": final_b,
        }
    (ACCEPT / "summary.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    overall = "pass" if not FAILED else "fail"
    code = 0 if not FAILED else 1
    manifest = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "technical_probe": True,
        "python": {"executable": sys.executable, "version": sys.version},
        "root": str(ROOT),
        "acceptance_dir": str(ACCEPT),
        "parameters": dict(PARAMS, betas=[0.0, 1.0]),
        "unittest": {
            "command": ut_cmd, "cwd": str(ROOT), "exit_code": ut.returncode,
            "env": {"PYTHONUTF8": "1", "PYTHONIOENCODING": "utf-8"},
            "stdout_saved_to": "unittest.stdout.log", "stderr_saved_to": "unittest.stderr.log",
        },
        "runs": {
            "beta0": {"exit_code": 0, "duration_seconds": runs[0.0]["duration_seconds"],
                      "trace_saved_to": "beta0.trace.json"},
            "beta1": {"exit_code": 0, "duration_seconds": runs[1.0]["duration_seconds"],
                      "trace_saved_to": "beta1.trace.json"},
        },
        "results": {
            "beta0": {"final_choice": runs[0.0]["result"]["final"]["choice"],
                      "loss": runs[0.0]["result"]["final"]["loss"],
                      "plurality": runs[0.0]["result"]["final"]["plurality"]},
            "beta1": {"final_choice": runs[1.0]["result"]["final"]["choice"],
                      "loss": runs[1.0]["result"]["final"]["loss"],
                      "plurality": runs[1.0]["result"]["final"]["plurality"]},
        },
        "sha256_sources": sources_before,
        "sha256_sources_after": sources_after,
        "material_sha256_before": material_before,
        "material_sha256_after": sha256_file(MATERIAL),
        "checks": CHECKS,
        "failed_checks": FAILED,
        "overall": overall,
        "driver_exit_code": code,
        "disclaimer": summary["disclaimer"],
    }
    (ACCEPT / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print("PROBE: overall=%s failed=%d total=%d" % (overall, len(FAILED), len(CHECKS)))
    print("UNITTEST_EXIT:", ut.returncode)
    print("BETA0: choice=%s loss=%s plurality=%s" % (
        runs[0.0]["result"]["final"]["choice"], runs[0.0]["result"]["final"]["loss"],
        runs[0.0]["result"]["final"]["plurality"]))
    print("BETA1: choice=%s loss=%s plurality=%s" % (
        runs[1.0]["result"]["final"]["choice"], runs[1.0]["result"]["final"]["loss"],
        runs[1.0]["result"]["final"]["plurality"]))
    for name in FAILED:
        print("FAILED:", name)
    return code


if __name__ == "__main__":
    sys.exit(main())
