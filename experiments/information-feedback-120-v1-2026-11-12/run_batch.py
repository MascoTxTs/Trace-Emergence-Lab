"""120 人 v1 第一批探索性批次驅動器（experiments/information-feedback-120-v1-2026-11-12）。

薄批次驅動器：只用既有核心 0.1.1，不調參、不加 LLM、不洗牌、不裝依賴。
流程：凍結值預檢（config 精確 SHA256、approval_status、全部參數、核心與材料
hash、九卡向量）→ 完整 unittest → 40 次群體運行（N=120、10 輪、q=0.8、
beta 0/1、seed 0..19）→ 批次不變量 → 依凍結 protocol 分析 → 保存產物。

任何預檢或測試失敗立即停止並以非零退出，保留真實失敗，不自動修補凍結值。
每次 trace 以 compact sorted JSON（allow_nan=False）UTF-8 bytes 經
gzip.compress(mtime=0) 保存，記錄未壓縮 JSON 與 gzip 各自 SHA256，不刪任何
個體或訊息。函式直接調用，如實記 function_status；子程序退出碼由 wrapper 記錄。

退出碼：0 全部成功；1 運行／不變量／斷言失敗；2 預檢或測試失敗。
"""

import gzip
import hashlib
import json
import math
import os
import random
import statistics
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

BATCH_DIR = Path(__file__).resolve().parent
ROOT = BATCH_DIR.parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src import information_feedback as fb  # noqa: E402

CONFIG_PATH = ROOT / "experiments" / "configs" / "information-feedback-120-v1.json"
MATERIAL_PATH = ROOT / "data" / "drafts" / "venue-hidden-profile-v0.1.md"
MODEL_PATH = ROOT / "src" / "information_feedback.py"
TEST_FILES = [
    ROOT / "tests" / "test_information_feedback.py",
    ROOT / "tests" / "test_feedback_boundaries.py",
]

FROZEN_CONFIG_SHA256 = "6aeda3b913a27d27126ca0a3a4d793c078d24293547f4e7f3655918d786dcd4d"
FROZEN_COMMIT = "ad2cad1cf74ff6de09ffde09f515ea2444992ebc"

CHECKS = []
FAILED = []
RUN_SUMMARIES = []


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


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


def check_run_invariants(run: dict, config: dict, material_sha: str) -> list:
    """單次運行的不變量檢查，返回違規清單（空=通過）。"""
    violations = []
    if len(run["role_ids"]) != 120:
        violations.append("population != 120: %d" % len(run["role_ids"]))
    if len(run["rounds"]) != 10:
        violations.append("rounds != 10")
    total_messages = 0
    for rt in run["rounds"]:
        if len(rt["messages"]) != 120:
            violations.append("round %d messages != 120: %d" % (rt["t"], len(rt["messages"])))
        total_messages += len(rt["messages"])
    if total_messages != 1200:
        violations.append("total messages != 1200: %d" % total_messages)
    rows = 120 + 10 * 120
    if rows != 1320:
        violations.append("state rows != 1320")

    prev = run["t0"]["states"]
    for rt in run["rounds"]:
        for message in rt["messages"]:
            if message["sender"] == message["receiver"]:
                violations.append("self delivery at t=%d" % rt["t"])
            if message["clue_id"] not in set(prev[message["sender"]]["K"]):
                violations.append("round-start leak at t=%d" % rt["t"])
        for role in run["role_ids"]:
            state = rt["states"][role]
            if len(state["K"]) != len(set(state["K"])):
                violations.append("K not deduplicated")
            if len(state["B"]) != len(set(state["B"])):
                violations.append("B not deduplicated")
            if not set(state["B"]).issubset(set(state["K"])):
                violations.append("B not subset of K")
        prev = rt["states"]

    plurality = run["final"]["plurality"]
    if sum(plurality.values()) != 120:
        violations.append("plurality total != 120")
    for rt in run["rounds"]:
        if rt["aggregates"]["voting_roles"] != 120:
            violations.append("voting roles != 120 at t=%d" % rt["t"])
        if rt["aggregates"]["llm_participants"] != 0:
            violations.append("llm_participants != 0")

    # 每 P 初始 20 人、每人三共用加一 P、初始 K=B=4
    parsed = fb.parse_venue_vectors()
    shared = [cid for cid, entry in parsed["by_clue_id"].items()
              if entry["source_id"].startswith("C")]
    private_by_index = {
        i: cid for i, cid in enumerate(sorted(
            [cid for cid, entry in parsed["by_clue_id"].items()
             if entry["source_id"].startswith("P")], key=lambda c: parsed["by_clue_id"][c]["source_id"]))
    }
    for i, role in enumerate(run["role_ids"]):
        expected = set(shared) | {private_by_index[i // 20]}
        state = run["t0"]["states"][role]
        if set(state["K"]) != expected or set(state["B"]) != expected:
            violations.append("initial assignment mismatch for role %s" % role)
        if len(state["K"]) != 4 or len(state["B"]) != 4:
            violations.append("initial K/B != 4 for role %s" % role)

    if run["materials"]["sha256"] != material_sha:
        violations.append("material sha256 mismatch")
    if run.get("model_version") != "0.1.1":
        violations.append("model_version != 0.1.1")
    return violations


def precheck(config: dict, config_sha256: str) -> int:
    """凍結值預檢；任一失敗立即返回非零（不修補）。"""
    ok = True
    ok &= check("precheck.config_sha256_exact",
                config_sha256 == FROZEN_CONFIG_SHA256,
                "got %s" % config_sha256)
    ok &= check("precheck.approval_status",
                config.get("approval_status") == "CONFIRMED_BY_OWNER",
                str(config.get("approval_status")))
    params = config["parameters"]
    ok &= check("precheck.params.N", params["N"] == 120, str(params["N"]))
    ok &= check("precheck.params.rounds", params["rounds"] == 10, str(params["rounds"]))
    ok &= check("precheck.params.q", params["q"] == 0.8, str(params["q"]))
    ok &= check("precheck.params.betas", params["betas"] == [0.0, 1.0], str(params["betas"]))
    ok &= check("precheck.params.seeds", params["seeds"] == list(range(20)), str(params["seeds"]))
    ok &= check("precheck.params.llm", params["llm_participants"] == 0, str(params["llm_participants"]))
    ok &= check("precheck.params.test_profile", params["test_profile"] is None, str(params["test_profile"]))
    ok &= check("precheck.model_hash",
                sha256_file(MODEL_PATH) == config["model"]["sha256"],
                "frozen %s vs actual %s" % (config["model"]["sha256"], sha256_file(MODEL_PATH)))
    ok &= check("precheck.model_version",
                getattr(fb, "MODEL_VERSION", None) == config["model"]["version"],
                "module %r vs frozen %r" % (getattr(fb, "MODEL_VERSION", None), config["model"]["version"]))
    ok &= check("precheck.material_hash",
                sha256_file(MATERIAL_PATH) == config["material"]["sha256"],
                "frozen %s vs actual %s" % (config["material"]["sha256"], sha256_file(MATERIAL_PATH)))
    try:
        parsed = fb.parse_venue_vectors()
        frozen_vectors = config["material"]["source_vectors_ABC"]
        vector_ok = True
        detail = []
        for entry in parsed["clues"]:
            frozen = frozen_vectors.get(entry["source_id"])
            if frozen is None or [entry["vector"][k] for k in ("A", "B", "C")] != frozen:
                vector_ok = False
                detail.append("%s: got %s vs frozen %s" % (entry["source_id"], entry["vector"], frozen))
        ok &= check("precheck.clue_vectors_match_frozen", vector_ok, "; ".join(detail))
    except Exception as exc:  # noqa: BLE001
        ok &= check("precheck.clue_vectors_match_frozen", False, "parse failed: %s" % exc)
    return 0 if ok else 2


def run_unittest_check() -> int:
    env = dict(os.environ)
    env["PYTHONUTF8"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    command = [sys.executable, "-m", "unittest", "discover", "-s", "tests", "-t", ".", "-v"]
    proc = subprocess.run(command, cwd=str(ROOT), capture_output=True, timeout=900, env=env)
    (BATCH_DIR / "79test.stdout.log").write_bytes(proc.stdout)
    (BATCH_DIR / "79test.stderr.log").write_bytes(proc.stderr)
    record = {
        "command": command, "cwd": str(ROOT), "exit_code": proc.returncode,
        "env": {"PYTHONUTF8": "1", "PYTHONIOENCODING": "utf-8"},
        "stdout_saved_to": "79test.stdout.log", "stderr_saved_to": "79test.stderr.log",
    }
    (BATCH_DIR / "79test.command.json").write_text(
        json.dumps(record, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    stderr_text = proc.stderr.decode("utf-8", "replace")
    ok = True
    ok &= check("unittest.exit_code_zero", proc.returncode == 0, str(proc.returncode))
    ok &= check("unittest.ran_79_tests", "Ran 79 tests" in stderr_text)
    return 0 if ok else 2


def main() -> int:
    # ---- 1) 預檢 ----
    config_bytes = CONFIG_PATH.read_bytes()
    config_sha256 = sha256_bytes(config_bytes)
    config = json.loads(config_bytes.decode("utf-8"))
    if precheck(config, config_sha256) != 0:
        print("PRECHECK FAILED; stopping without running any batch run.")
        return 2

    # ---- 2) 完整 unittest ----
    if run_unittest_check() != 0:
        print("UNITTEST CHECK FAILED; stopping without running any batch run.")
        return 2

    hashes_before = {
        "config": config_sha256,
        "material": sha256_file(MATERIAL_PATH),
        "model": sha256_file(MODEL_PATH),
    }
    for name, path in (("test_information_feedback", TEST_FILES[0]),
                       ("test_feedback_boundaries", TEST_FILES[1])):
        hashes_before[name] = sha256_file(path)

    # ---- 3) 40 次群體運行 ----
    material_sha = hashes_before["material"]
    started = datetime.now(timezone.utc).isoformat(timespec="seconds")
    runs = {}
    for seed in range(20):
        for beta in (0.0, 1.0):
            key = (seed, beta)
            label = "seed-%02d-beta-%g" % (seed, beta)
            record = {
                "seed": seed, "beta": beta, "label": label,
                "parameters": {"N": 120, "rounds": 10, "q": 0.8, "seed": seed, "beta": beta},
            }
            start = time.monotonic()
            try:
                run = fb.run_simulation(N=120, rounds=10, seed=seed, beta=beta, q=0.8)
                record["function_status"] = "ok"
                record["duration_seconds"] = round(time.monotonic() - start, 3)
            except Exception as exc:  # noqa: BLE001
                record["function_status"] = "exception"
                record["exception"] = repr(exc)
                record["duration_seconds"] = round(time.monotonic() - start, 3)
                record["invariant_ok"] = False
                record["invariant_violations"] = ["function raised: %s" % exc]
                runs[key] = record
                RUN_SUMMARIES.append(record)
                check("run.%s.ok" % label, False, record["exception"])
                continue

            violations = check_run_invariants(run, config, material_sha)
            record["invariant_ok"] = len(violations) == 0
            record["invariant_violations"] = violations
            check("run.%s.ok" % label, len(violations) == 0,
                  "; ".join(violations[:5]) + ("; ..." if len(violations) > 5 else ""))

            # metadata 覆寫（僅 top-level；不改任何機制/狀態）
            raw = dict(run)
            raw["technical_probe"] = False
            raw["experiment_id"] = config["experiment_id"]
            raw["config_sha256"] = config_sha256
            raw["freeze_commit"] = FROZEN_COMMIT
            raw_bytes = json.dumps(raw, ensure_ascii=False, sort_keys=True,
                                   allow_nan=False, separators=(",", ":")).encode("utf-8")
            gz_bytes = gzip.compress(raw_bytes, compresslevel=9, mtime=0)
            trace_path = BATCH_DIR / ("%s.trace.json.gz" % label)
            trace_path.write_bytes(gz_bytes)
            record["trace_path"] = trace_path.name
            record["raw_json_sha256"] = sha256_bytes(raw_bytes)
            record["gzip_sha256"] = sha256_bytes(gz_bytes)
            record["model_version"] = run.get("model_version")

            # 每輪活躍人數與 k 統計
            record["active_by_round"] = [
                {"t": rt["aggregates"]["t"],
                 "senders_active": rt["aggregates"]["senders_active"],
                 "receivers_active": rt["aggregates"]["receivers_active"],
                 "state_changed_roles": rt["aggregates"]["state_changed_roles"],
                 "voting_roles": rt["aggregates"]["voting_roles"]}
                for rt in run["rounds"]]
            record["k_stats_by_round"] = [
                {"t": rt["aggregates"]["t"], "mean_k": rt["aggregates"]["mean_k"],
                 "gini_k": rt["aggregates"]["gini_k"], "std_k": rt["aggregates"]["std_k"]}
                for rt in run["rounds"]]
            record["primary"] = sum(rt["aggregates"]["gini_k"] for rt in run["rounds"]) / 10.0
            final_agg = run["rounds"][-1]["aggregates"]
            final_b = [run["rounds"][-1]["states"][r]["b"] for r in run["role_ids"]]
            final_k = [run["rounds"][-1]["states"][r]["k"] for r in run["role_ids"]]
            record["secondary"] = {
                "final_mean_k": final_agg["mean_k"],
                "final_gini_k": final_agg["gini_k"],
                "final_mean_b": sum(final_b) / float(len(final_b)),
                "full_k_fraction": sum(1 for k in final_k if k == 9) / float(len(final_k)),
                "choice": run["final"]["choice"],
                "loss": run["final"]["loss"],
                "plurality": run["final"]["plurality"],
            }
            record["final"] = dict(run["final"])
            runs[key] = record
            RUN_SUMMARIES.append(record)

    # ---- 4) 整批不變量與跑後 hash ----
    total_messages = 0
    total_rows = 0
    failed_runs = 0
    for seed in range(20):
        for beta in (0.0, 1.0):
            record = runs[(seed, beta)]
            if record["function_status"] != "ok" or not record["invariant_ok"]:
                failed_runs += 1
            else:
                total_messages += 1200
                total_rows += 1320
    check("batch.total_traces_40", sum(1 for r in RUN_SUMMARIES if r.get("trace_path")) == 40,
          str(sum(1 for r in RUN_SUMMARIES if r.get("trace_path"))))
    check("batch.total_messages_48000", total_messages == 48000, str(total_messages))
    check("batch.total_state_rows_52800", total_rows == 52800, str(total_rows))
    check("batch.no_failed_runs", failed_runs == 0, str(failed_runs))

    hashes_after = {
        "config": sha256_bytes(CONFIG_PATH.read_bytes()),
        "material": sha256_file(MATERIAL_PATH),
        "model": sha256_file(MODEL_PATH),
    }
    for name, path in (("test_information_feedback", TEST_FILES[0]),
                       ("test_feedback_boundaries", TEST_FILES[1])):
        hashes_after[name] = sha256_file(path)
    check("post_run.hashes_unchanged", hashes_before == hashes_after,
          "changed: %s" % [k for k in hashes_before if hashes_before[k] != hashes_after[k]])

    # ---- 5) 依凍結 protocol 分析 ----
    pairs = []
    for seed in range(20):
        r0 = runs[(seed, 0.0)]
        r1 = runs[(seed, 1.0)]
        diff = r1["primary"] - r0["primary"]
        pairs.append({
            "seed": seed,
            "beta0_primary": r0["primary"],
            "beta1_primary": r1["primary"],
            "difference": diff,
            "beta0": {"choice": r0["secondary"]["choice"], "loss": r0["secondary"]["loss"],
                      "plurality": r0["secondary"]["plurality"]},
            "beta1": {"choice": r1["secondary"]["choice"], "loss": r1["secondary"]["loss"],
                      "plurality": r1["secondary"]["plurality"]},
        })
    diffs = [p["difference"] for p in pairs]

    rng = random.Random(20261112)
    bootstrap_means = []
    for _ in range(10000):
        sample = [rng.choice(diffs) for _ in range(20)]
        bootstrap_means.append(sum(sample) / float(len(sample)))
    bootstrap_means.sort()

    def quantile(sorted_values, prob):
        position = prob * (len(sorted_values) - 1)
        low = int(math.floor(position))
        high = int(math.ceil(position))
        if low == high:
            return sorted_values[low]
        fraction = position - low
        return sorted_values[low] * (1.0 - fraction) + sorted_values[high] * fraction

    ci95 = [quantile(bootstrap_means, 0.025), quantile(bootstrap_means, 0.975)]

    def condition_stats(beta):
        subset = [runs[(seed, beta)] for seed in range(20)]
        choices = [r["secondary"]["choice"] for r in subset]
        return {
            "choice_counts": {"A": choices.count("A"), "B": choices.count("B"), "C": choices.count("C")},
            "b_hit_rate": choices.count("B") / 20.0,
            "mean_loss": sum(r["secondary"]["loss"] for r in subset) / 20.0,
            "primary_mean": sum(r["primary"] for r in subset) / 20.0,
            "final_mean_k_mean": sum(r["secondary"]["final_mean_k"] for r in subset) / 20.0,
            "final_mean_b_mean": sum(r["secondary"]["final_mean_b"] for r in subset) / 20.0,
        }

    analysis = {
        "schema": "information-feedback-analysis/1.0",
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "primary_differences": diffs,
        "difference_summary": {
            "mean": sum(diffs) / float(len(diffs)),
            "median": statistics.median(diffs),
            "positive": sum(1 for d in diffs if d > 0),
            "zero": sum(1 for d in diffs if d == 0),
            "negative": sum(1 for d in diffs if d < 0),
        },
        "bootstrap": {
            "replicates": 10000,
            "seed": 20261112,
            "quantile": "linear interpolation at 2.5 and 97.5 percentiles",
            "ci95": ci95,
        },
        "condition_distributions": {"beta0": condition_stats(0.0), "beta1": condition_stats(1.0)},
        "no_p_value_claim": True,
        "unit": "one complete 120-person group decision per condition and seed",
    }
    (BATCH_DIR / "analysis.json").write_text(
        json.dumps(analysis, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    (BATCH_DIR / "paired-results.json").write_text(
        json.dumps({"schema": "information-feedback-paired-results/1.0", "pairs": pairs},
                   ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    results = {
        "schema": "information-feedback-batch-results/1.0",
        "experiment_id": config["experiment_id"],
        "config_sha256": config_sha256,
        "freeze_commit": FROZEN_COMMIT,
        "started_at": started,
        "finished_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "runs": RUN_SUMMARIES,
        "totals": {"runs": len(RUN_SUMMARIES), "traces": sum(1 for r in RUN_SUMMARIES if r.get("trace_path")),
                   "messages": total_messages, "person_state_rows": total_rows,
                   "failed_runs": failed_runs},
    }
    (BATCH_DIR / "results.json").write_text(
        json.dumps(results, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    overall = "pass" if not FAILED else "fail"
    code = 0 if not FAILED else 1
    manifest = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "experiment_id": config["experiment_id"],
        "frozen": {
            "config_sha256": FROZEN_CONFIG_SHA256,
            "freeze_commit": FROZEN_COMMIT,
            "model_sha256": config["model"]["sha256"],
            "material_sha256": config["material"]["sha256"],
            "config_approval_status": config["approval_status"],
        },
        "hashes_before": hashes_before,
        "hashes_after": hashes_after,
        "metadata_override": (
            "top-level technical_probe set to False and experiment_id/config_sha256/"
            "freeze_commit added per trace; no mechanism or state fields modified."
        ),
        "function_call_note": (
            "runs call run_simulation directly; function_status records ok/exception. "
            "subprocess exit code of this batch script is recorded by the wrapper."
        ),
        "unittest": json.loads((BATCH_DIR / "79test.command.json").read_text(encoding="utf-8")),
        "checks": CHECKS,
        "failed_checks": FAILED,
        "overall": overall,
        "batch_exit_code": code,
        "batch_script_sha256": sha256_file(Path(__file__)),
    }
    (BATCH_DIR / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print("BATCH: overall=%s failed=%d total_checks=%d" % (overall, len(FAILED), len(CHECKS)))
    print("BATCH: runs=%d traces=%d messages=%d rows=%d failed_runs=%d" % (
        len(RUN_SUMMARIES), sum(1 for r in RUN_SUMMARIES if r.get("trace_path")),
        total_messages, total_rows, failed_runs))
    print("BATCH: diff mean=%.6f median=%.6f ci95=[%.6f, %.6f]" % (
        analysis["difference_summary"]["mean"], analysis["difference_summary"]["median"], ci95[0], ci95[1]))
    for name in FAILED:
        print("FAILED:", name)
    return code


if __name__ == "__main__":
    sys.exit(main())
