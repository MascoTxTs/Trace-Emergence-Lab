"""q 敏感性 v1 正式批次驅動器（experiments/information-feedback-120-q-sensitivity-v1-2026-11-12）。

正式配置與協議已事前凍結（config SHA256 8419662a…、commit 45feaaad…）。本驅動器：
- 預檢：正式 config 精確 hash／approval／全部規則、原 v1 配置與核心／材料 hash、
  九卡向量、原 40 份 trace 的 gzip 及解壓 JSON hash 與 results、完整 79 項必要測試。
  任一失敗立即停止並以非零退出，保留真實失敗，不修補、不替換種子。
- 新運行只含 q=0.5／1.0（β0/1、seed 0–19、N=120、10 輪），共 80 次；q=0.8 逐檔
  核對後引用原 40 次（不重跑、不當新增樣本、不複寫原 trace）。
- 跨 q 正確性驗證（每 seed/β 區塊）：K 一致、投遞欄位（採納欄位除外）一致、
  received/new_distinct/duplicates 一致、k 統計與接收活躍一致、B(.5)⊆B(.8)⊆B(1)、
  q1 時 B=K、每輪 B 票數隨 q 非遞減、最終損失非遞增。這是預定正確性條件，
  不是新研究發現。
- 分析依正式配置：主摘要 = 最終 B 票比例；另報 B 命中、損失、平均 b；q 對比、
  β 對比與交互對比；配對區塊 bootstrap 10000 次（seed 20261112，每次
  rng.choice(list(range(20))) 抽 20 個索引，同一索引向量用於所有指標與對比；
  線性插值 2.5/97.5 百分位）；無 p 值、無多重比較校正。

函式直接呼叫核心 run_simulation，如實記錄 function_status；本腳本的子程序退出碼由
wrapper 記錄。退出碼：0 全部通過；1 運行／不變量／斷言失敗；2 預檢或測試失敗。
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

CONFIG_PATH = ROOT / "experiments" / "configs" / "information-feedback-q-sensitivity-v1.json"
BASE_CONFIG_PATH = ROOT / "experiments" / "configs" / "information-feedback-120-v1.json"
MATERIAL_PATH = ROOT / "data" / "drafts" / "venue-hidden-profile-v0.1.md"
MODEL_PATH = ROOT / "src" / "information_feedback.py"
OLD_DIR = ROOT / "experiments" / "information-feedback-120-v1-2026-11-12"
TEST_FILES = [
    ROOT / "tests" / "test_information_feedback.py",
    ROOT / "tests" / "test_feedback_boundaries.py",
]

FROZEN_CONFIG_SHA256 = "8419662aaa667a79156c09c776f8bcdd84b03f0a17493342d5558c37d8049cdf"
FROZEN_COMMIT = "45feaaadf22e67ebf52dcb2fa3fb0b749e3edecb"

Q_NEW = (0.5, 1.0)
Q_REUSED = 0.8
SEEDS = list(range(20))
BETAS = (0.0, 1.0)
DELIVER_FIELDS = ["t", "sender", "receiver", "clue_id", "k_sender", "k_receiver",
                  "p_selected", "was_new_at_round_start", "is_first_delivery_this_round"]
METRICS = ["B_vote_share", "b_hit", "loss", "mean_b"]

CHECKS = []
FAILED = []
NEW_RUN_SUMMARIES = []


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


def states_at(trace: dict, t: int) -> dict:
    if t == 0:
        return trace["t0"]["states"]
    return trace["rounds"][t - 1]["states"]


def agg_at(trace: dict, t: int) -> dict:
    if t == 0:
        return trace["t0"]["aggregates"]
    return trace["rounds"][t - 1]["aggregates"]


def check_run_invariants(run: dict, q: float, material_sha: str) -> list:
    """單次新運行的不變量檢查（含 q 特有正確性條件）。"""
    violations = []
    if len(run["role_ids"]) != 120:
        violations.append("population != 120")
    if len(run["rounds"]) != 10:
        violations.append("rounds != 10")
    total_messages = 0
    for rt in run["rounds"]:
        if len(rt["messages"]) != 120:
            violations.append("round %d messages != 120" % rt["t"])
        total_messages += len(rt["messages"])
    if total_messages != 1200:
        violations.append("total messages != 1200: %d" % total_messages)

    parsed = fb.parse_venue_vectors()
    p_clues = {cid for cid, entry in parsed["by_clue_id"].items()
               if entry["source_id"].startswith("P")}
    shared = [cid for cid, entry in parsed["by_clue_id"].items()
              if entry["source_id"].startswith("C")]
    private_by_index = {i: cid for i, cid in enumerate(sorted(
        p_clues, key=lambda c: parsed["by_clue_id"][c]["source_id"]))}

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

    if sum(run["final"]["plurality"].values()) != 120:
        violations.append("plurality total != 120")
    for rt in run["rounds"]:
        if rt["aggregates"]["voting_roles"] != 120:
            violations.append("voting roles != 120")
        if rt["aggregates"]["llm_participants"] != 0:
            violations.append("llm_participants != 0")

    for i, role in enumerate(run["role_ids"]):
        expected = set(shared) | {private_by_index[i // 20]}
        state = run["t0"]["states"][role]
        if set(state["K"]) != expected or set(state["B"]) != expected:
            violations.append("initial assignment mismatch for role %s" % role)

    if run["materials"]["sha256"] != material_sha:
        violations.append("material sha256 mismatch")
    if run.get("model_version") != "0.1.1":
        violations.append("model_version != 0.1.1")

    # 本點數設計的預定正確性條件：投 B 者須至少採納 4 種 P（總 b>=7）；無人投 C。
    for t in range(11):
        for role in run["role_ids"]:
            state = states_at(run, t)[role]
            if state["vote"] == "C":
                violations.append("vote C at t=%d role=%s" % (t, role))
            if state["vote"] == "B":
                p_count = sum(1 for c in state["B"] if c in p_clues)
                if state["b"] < 7 or p_count < 4:
                    violations.append("B vote without >=4 P cards at t=%d role=%s b=%d" % (t, role, state["b"]))
    if run["final"]["choice"] == "C":
        violations.append("group choice C")
    # 條件式正確性要求：當群體當選 B 時，B 票必須 >=61（多數門檻）。
    if run["final"]["choice"] == "B" and run["final"]["plurality"]["B"] < 61:
        violations.append("group B chosen with < 61 B votes: %d" % run["final"]["plurality"]["B"])
    return violations


def verify_cross_q(tr5: dict, tr8: dict, tr1: dict) -> list:
    """固定 seed/β 跨 q 正確性驗證，返回違規清單。"""
    violations = []
    for t in range(11):
        s5 = states_at(tr5, t)
        s8 = states_at(tr8, t)
        s1 = states_at(tr1, t)
        for role in s5:
            k5 = set(s5[role]["K"])
            k8 = set(s8[role]["K"])
            k1 = set(s1[role]["K"])
            if not (k5 == k8 == k1):
                violations.append("K mismatch at t=%d role=%s" % (t, role))
            b5 = set(s5[role]["B"])
            b8 = set(s8[role]["B"])
            b1 = set(s1[role]["B"])
            if not (b5 <= b8 <= b1):
                violations.append("B not nested at t=%d role=%s" % (t, role))
            if t > 0 and b1 != k1:
                violations.append("q=1 B != K at t=%d role=%s" % (t, role))
        if t > 0:
            a5 = agg_at(tr5, t)
            a8 = agg_at(tr8, t)
            a1 = agg_at(tr1, t)
            for field in ("mean_k", "gini_k", "std_k", "receivers_active", "senders_active",
                          "state_changed_roles", "voting_roles"):
                if not (a5[field] == a8[field] == a1[field]):
                    violations.append("aggregate %s mismatch at t=%d" % (field, t))
            bvotes5 = sum(1 for r in s5 if s5[r]["vote"] == "B")
            bvotes8 = sum(1 for r in s8 if s8[r]["vote"] == "B")
            bvotes1 = sum(1 for r in s1 if s1[r]["vote"] == "B")
            if not (bvotes5 <= bvotes8 <= bvotes1):
                violations.append("B votes not monotone in q at t=%d: %d/%d/%d" % (t, bvotes5, bvotes8, bvotes1))

    for rt5, rt8, rt1 in zip(tr5["rounds"], tr8["rounds"], tr1["rounds"]):
        if not (len(rt5["messages"]) == len(rt8["messages"]) == len(rt1["messages"]) == 120):
            violations.append("message count mismatch at t=%d" % rt5["t"])
            continue
        for m5, m8, m1 in zip(rt5["messages"], rt8["messages"], rt1["messages"]):
            for field in DELIVER_FIELDS:
                if not (m5[field] == m8[field] == m1[field]):
                    violations.append("delivery field %s mismatch at t=%d" % (field, rt5["t"]))
                    break
        for role in rt5["states"]:
            for field in ("received", "new_distinct", "duplicates"):
                if not (rt5["states"][role][field] == rt8["states"][role][field] == rt1["states"][role][field]):
                    violations.append("count %s mismatch at t=%d role=%s" % (field, rt5["t"], role))

    l5, l8, l1 = tr5["final"]["loss"], tr8["final"]["loss"], tr1["final"]["loss"]
    if not (l5 >= l8 >= l1):
        violations.append("loss not non-increasing in q: %s/%s/%s" % (l5, l8, l1))
    return violations


def precheck_config(config: dict, config_sha256: str) -> int:
    ok = True
    ok &= check("precheck.config_sha256_exact", config_sha256 == FROZEN_CONFIG_SHA256,
                "got %s" % config_sha256)
    ok &= check("precheck.approval_status", config.get("approval_status") == "CONFIRMED_BY_OWNER",
                str(config.get("approval_status")))
    ok &= check("precheck.status", config.get("status") == "FROZEN_BEFORE_EXECUTION",
                str(config.get("status")))
    params = config["parameters_fixed"]
    ok &= check("precheck.params.N", params["N"] == 120, str(params["N"]))
    ok &= check("precheck.params.rounds", params["rounds"] == 10, str(params["rounds"]))
    ok &= check("precheck.params.betas", params["betas"] == [0.0, 1.0], str(params["betas"]))
    ok &= check("precheck.params.seeds", params["seeds"] == list(range(20)), str(params["seeds"]))
    ok &= check("precheck.params.llm", params["llm_participants"] == 0, str(params["llm_participants"]))
    ok &= check("precheck.new_q_values", config["new_execution_q_values"] == [0.5, 1.0],
                str(config["new_execution_q_values"]))
    ok &= check("precheck.reuse_q", config["reuse_q"] == 0.8, str(config["reuse_q"]))
    ok &= check("precheck.model_hash", sha256_file(MODEL_PATH) == config["model"]["sha256"],
                "frozen %s vs actual %s" % (config["model"]["sha256"], sha256_file(MODEL_PATH)))
    ok &= check("precheck.model_version",
                getattr(fb, "MODEL_VERSION", None) == config["model"]["version"],
                "module %r vs frozen %r" % (getattr(fb, "MODEL_VERSION", None), config["model"]["version"]))
    ok &= check("precheck.model_mechanism_unchanged", config["model"]["mechanism_changes"] is False)
    ok &= check("precheck.material_hash",
                sha256_file(MATERIAL_PATH) == config["material"]["sha256"],
                "frozen %s vs actual %s" % (config["material"]["sha256"], sha256_file(MATERIAL_PATH)))
    ok &= check("precheck.base_config_hash",
                sha256_file(BASE_CONFIG_PATH) == config["base_config"]["sha256"],
                "frozen %s vs actual %s" % (config["base_config"]["sha256"], sha256_file(BASE_CONFIG_PATH)))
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


def precheck_reuse(config: dict, old_results: dict, old_results_bytes: bytes) -> int:
    ok = True
    reuse = config["reuse"]
    ok &= check("precheck.reuse.manifest_sha256",
                sha256_file(OLD_DIR / "manifest.json") == reuse["manifest_sha256"],
                "frozen %s vs actual %s" % (reuse["manifest_sha256"], sha256_file(OLD_DIR / "manifest.json")))
    ok &= check("precheck.reuse.results_sha256",
                sha256_bytes(old_results_bytes) == reuse["results_sha256"],
                "frozen %s vs actual %s" % (reuse["results_sha256"], sha256_bytes(old_results_bytes)))
    ok &= check("precheck.reuse.run_count", len(old_results["runs"]) == 40, str(len(old_results["runs"])))
    mismatch = []
    for record in old_results["runs"]:
        path = OLD_DIR / record["trace_path"]
        gz_bytes = path.read_bytes()
        if sha256_bytes(gz_bytes) != record.get("gzip_sha256"):
            mismatch.append("gzip hash mismatch: %s" % record["trace_path"])
        if sha256_bytes(gzip.decompress(gz_bytes)) != record.get("raw_json_sha256"):
            mismatch.append("raw hash mismatch: %s" % record["trace_path"])
    ok &= check("precheck.reuse.40_trace_hashes", not mismatch, "; ".join(mismatch[:5]))
    for record in old_results["runs"]:
        if record["function_status"] != "ok" or not record["invariant_ok"]:
            ok &= check("precheck.reuse.old_runs_ok", False, "old run not ok: %s" % record["label"])
            break
    return 0 if ok else 2


def run_unittest_check() -> int:
    env = dict(os.environ)
    env["PYTHONUTF8"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    command = [sys.executable, "-m", "unittest", "discover", "-s", "tests", "-t", ".", "-v"]
    proc = subprocess.run(command, cwd=str(ROOT), capture_output=True, timeout=900, env=env)
    (BATCH_DIR / "79test.stdout.log").write_bytes(proc.stdout)
    (BATCH_DIR / "79test.stderr.log").write_bytes(proc.stderr)
    (BATCH_DIR / "79test.command.json").write_text(json.dumps(
        {"command": command, "cwd": str(ROOT), "exit_code": proc.returncode,
         "env": {"PYTHONUTF8": "1", "PYTHONIOENCODING": "utf-8"},
         "stdout_saved_to": "79test.stdout.log", "stderr_saved_to": "79test.stderr.log"},
        ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    stderr_text = proc.stderr.decode("utf-8", "replace")
    ok = True
    ok &= check("unittest.exit_code_zero", proc.returncode == 0, str(proc.returncode))
    ok &= check("unittest.ran_79_tests", "Ran 79 tests" in stderr_text)
    return 0 if ok else 2


def run_one(seed: int, beta: float, q: float, material_sha: str):
    """執行一次群體運行並返回 (record, trace_dict_or_None)。"""
    record = {
        "seed": seed, "beta": beta, "q": q,
        "label": "seed-%02d-beta-%g-q%s" % (seed, beta, q),
        "parameters": {"N": 120, "rounds": 10, "seed": seed, "beta": beta, "q": q},
    }
    start = time.monotonic()
    try:
        run = fb.run_simulation(N=120, rounds=10, seed=seed, beta=beta, q=q)
        record["function_status"] = "ok"
        record["duration_seconds"] = round(time.monotonic() - start, 3)
    except Exception as exc:  # noqa: BLE001
        record["function_status"] = "exception"
        record["exception"] = repr(exc)
        record["duration_seconds"] = round(time.monotonic() - start, 3)
        record["invariant_ok"] = False
        record["invariant_violations"] = ["function raised: %s" % exc]
        return record, None

    violations = check_run_invariants(run, q, material_sha)
    record["invariant_ok"] = len(violations) == 0
    record["invariant_violations"] = violations
    record["model_version"] = run.get("model_version")
    record["primary"] = sum(rt["aggregates"]["gini_k"] for rt in run["rounds"]) / 10.0
    record["k_stats_by_round"] = [
        {"t": rt["aggregates"]["t"], "mean_k": rt["aggregates"]["mean_k"],
         "gini_k": rt["aggregates"]["gini_k"], "std_k": rt["aggregates"]["std_k"]}
        for rt in run["rounds"]]
    record["b_stats_by_round"] = []
    for rt in run["rounds"]:
        b_values = [rt["states"][r]["b"] for r in run["role_ids"]]
        record["b_stats_by_round"].append({
            "t": rt["t"],
            "mean_b": sum(b_values) / float(len(b_values)),
            "gini_b": fb.gini(b_values),
            "std_b": statistics.pstdev(b_values) if len(b_values) > 1 else 0.0,
        })
    record["active_by_round"] = [
        {"t": rt["aggregates"]["t"], "senders_active": rt["aggregates"]["senders_active"],
         "receivers_active": rt["aggregates"]["receivers_active"],
         "state_changed_roles": rt["aggregates"]["state_changed_roles"],
         "voting_roles": rt["aggregates"]["voting_roles"]}
        for rt in run["rounds"]]
    final_agg = run["rounds"][-1]["aggregates"]
    final_b = [run["rounds"][-1]["states"][r]["b"] for r in run["role_ids"]]
    final_k = [run["rounds"][-1]["states"][r]["k"] for r in run["role_ids"]]
    record["final"] = dict(run["final"])
    record["secondary"] = {
        "final_mean_k": final_agg["mean_k"],
        "final_gini_k": final_agg["gini_k"],
        "final_mean_b": sum(final_b) / float(len(final_b)),
        "full_k_fraction": sum(1 for k in final_k if k == 9) / float(len(final_k)),
        "B_vote_share": run["final"]["plurality"]["B"] / 120.0,
        "b_hit": 1 if run["final"]["choice"] == "B" else 0,
        "loss": run["final"]["loss"],
        "choice": run["final"]["choice"],
        "plurality": run["final"]["plurality"],
    }
    return record, run


def quantile(sorted_values, prob):
    position = prob * (len(sorted_values) - 1)
    low = int(math.floor(position))
    high = int(math.ceil(position))
    if low == high:
        return sorted_values[low]
    fraction = position - low
    return sorted_values[low] * (1.0 - fraction) + sorted_values[high] * fraction


def main() -> int:
    # ---- 1) 預檢：正式配置 ----
    config_bytes = CONFIG_PATH.read_bytes()
    config_sha256 = sha256_bytes(config_bytes)
    config = json.loads(config_bytes.decode("utf-8"))
    if precheck_config(config, config_sha256) != 0:
        print("PRECHECK CONFIG FAILED; stopping.")
        return 2

    # ---- 2) 預檢：原 v1 引用資料 ----
    old_results_bytes = (OLD_DIR / "results.json").read_bytes()
    old_results = json.loads(old_results_bytes.decode("utf-8"))
    if precheck_reuse(config, old_results, old_results_bytes) != 0:
        print("PRECHECK REUSE FAILED; stopping.")
        return 2

    # ---- 3) 完整 79 項必要測試 ----
    if run_unittest_check() != 0:
        print("UNITTEST CHECK FAILED; stopping.")
        return 2

    hashes_before = {
        "config": config_sha256,
        "base_config": sha256_file(BASE_CONFIG_PATH),
        "material": sha256_file(MATERIAL_PATH),
        "model": sha256_file(MODEL_PATH),
        "old_manifest": sha256_file(OLD_DIR / "manifest.json"),
        "old_results": sha256_bytes(old_results_bytes),
    }
    for name, path in (("test_information_feedback", TEST_FILES[0]),
                       ("test_feedback_boundaries", TEST_FILES[1])):
        hashes_before[name] = sha256_file(path)

    material_sha = hashes_before["material"]
    old_by_key = {(r["seed"], r["beta"]): r for r in old_results["runs"]}
    started = datetime.now(timezone.utc).isoformat(timespec="seconds")

    # ---- 4) 80 次新運行（逐 seed/β 區塊，跨 q 驗證後寫 gz） ----
    total_new_messages = 0
    total_new_rows = 0
    failed_runs = 0
    block_results = []
    for seed in SEEDS:
        for beta in BETAS:
            block_label = "seed-%02d-beta-%g" % (seed, beta)
            rec5, tr5 = run_one(seed, beta, 0.5, material_sha)
            rec1, tr1 = run_one(seed, beta, 1.0, material_sha)
            for rec in (rec5, rec1):
                check("run.%s.ok" % rec["label"], rec["function_status"] == "ok" and rec["invariant_ok"],
                      "; ".join(rec["invariant_violations"][:5]) + ("; ..." if len(rec["invariant_violations"]) > 5 else ""))
                if rec["function_status"] != "ok" or not rec["invariant_ok"]:
                    failed_runs += 1
                else:
                    total_new_messages += 1200
                    total_new_rows += 1320

            cross_violations = []
            if tr5 is not None and tr1 is not None:
                old_rec = old_by_key[(seed, beta)]
                gz_bytes = (OLD_DIR / old_rec["trace_path"]).read_bytes()
                tr8 = json.loads(gzip.decompress(gz_bytes).decode("utf-8"))
                cross_violations = verify_cross_q(tr5, tr8, tr1)
            else:
                cross_violations = ["skipped: run failed"]
            block_results.append({
                "seed": seed, "beta": beta, "label": block_label,
                "cross_q_ok": len(cross_violations) == 0,
                "cross_q_violations": cross_violations,
            })
            check("block.%s.cross_q" % block_label, not cross_violations,
                  "; ".join(cross_violations[:5]) + ("; ..." if len(cross_violations) > 5 else ""))

            for rec, tr in ((rec5, tr5), (rec1, tr1)):
                if tr is None:
                    NEW_RUN_SUMMARIES.append(rec)
                    continue
                raw = dict(tr)
                raw["technical_probe"] = False
                raw["experiment_id"] = config["experiment_id"]
                raw["config_sha256"] = config_sha256
                raw["freeze_commit"] = FROZEN_COMMIT
                raw_bytes = json.dumps(raw, ensure_ascii=False, sort_keys=True,
                                       allow_nan=False, separators=(",", ":")).encode("utf-8")
                gz_out = gzip.compress(raw_bytes, compresslevel=9, mtime=0)
                trace_path = BATCH_DIR / ("%s.trace.json.gz" % rec["label"])
                trace_path.write_bytes(gz_out)
                rec["trace_path"] = trace_path.name
                rec["raw_json_sha256"] = sha256_bytes(raw_bytes)
                rec["gzip_sha256"] = sha256_bytes(gz_out)
                NEW_RUN_SUMMARIES.append(rec)
                del tr

    check("batch.new_traces_80",
          sum(1 for r in NEW_RUN_SUMMARIES if r.get("trace_path")) == 80,
          str(sum(1 for r in NEW_RUN_SUMMARIES if r.get("trace_path"))))
    check("batch.new_messages_96000", total_new_messages == 96000, str(total_new_messages))
    check("batch.new_state_rows_105600", total_new_rows == 105600, str(total_new_rows))
    check("batch.no_failed_runs", failed_runs == 0, str(failed_runs))

    # ---- 5) 跑後 hash 未變 ----
    hashes_after = {
        "config": sha256_bytes(CONFIG_PATH.read_bytes()),
        "base_config": sha256_file(BASE_CONFIG_PATH),
        "material": sha256_file(MATERIAL_PATH),
        "model": sha256_file(MODEL_PATH),
        "old_manifest": sha256_file(OLD_DIR / "manifest.json"),
        "old_results": sha256_bytes((OLD_DIR / "results.json").read_bytes()),
    }
    for name, path in (("test_information_feedback", TEST_FILES[0]),
                       ("test_feedback_boundaries", TEST_FILES[1])):
        hashes_after[name] = sha256_file(path)
    check("post_run.hashes_unchanged", hashes_before == hashes_after,
          "changed: %s" % [k for k in hashes_before if hashes_before[k] != hashes_after[k]])

    # ---- 6) 依正式配置分析 ----
    block_metrics = {}
    for seed in SEEDS:
        block_metrics[seed] = {}
        for q in (0.5, 0.8, 1.0):
            block_metrics[seed][q] = {}
            for beta in BETAS:
                if q == Q_REUSED:
                    rec = old_by_key[(seed, beta)]
                    block_metrics[seed][q][beta] = {
                        "B_vote_share": rec["secondary"]["plurality"]["B"] / 120.0,
                        "b_hit": 1 if rec["secondary"]["choice"] == "B" else 0,
                        "loss": rec["secondary"]["loss"],
                        "mean_b": rec["secondary"]["final_mean_b"],
                    }
                else:
                    match = [r for r in NEW_RUN_SUMMARIES if r["seed"] == seed and r["beta"] == beta and r["q"] == q][0]
                    block_metrics[seed][q][beta] = {
                        "B_vote_share": match["secondary"]["B_vote_share"],
                        "b_hit": match["secondary"]["b_hit"],
                        "loss": match["secondary"]["loss"],
                        "mean_b": match["secondary"]["final_mean_b"],
                    }

    rng = random.Random(20261112)
    index_vectors = []
    for _ in range(10000):
        index_vectors.append([rng.choice(list(range(20))) for _ in range(20)])

    def metric_values(q, beta, metric):
        return [block_metrics[seed][q][beta][metric] for seed in SEEDS]

    def bootstrap_summary(values):
        means = []
        for idx in index_vectors:
            means.append(sum(values[i] for i in idx) / 20.0)
        means.sort()
        return {
            "n": len(values),
            "values": values,
            "mean": sum(values) / float(len(values)),
            "median": statistics.median(values),
            "positive": sum(1 for v in values if v > 0),
            "zero": sum(1 for v in values if v == 0),
            "negative": sum(1 for v in values if v < 0),
            "ci95": [quantile(means, 0.025), quantile(means, 0.975)],
        }

    contrast_specs = []
    for beta in BETAS:
        contrast_specs.append(("q05_minus_q08_beta%g" % beta, 0.5, beta, 0.8, beta))
        contrast_specs.append(("q1_minus_q08_beta%g" % beta, 1.0, beta, 0.8, beta))
    for q in (0.5, 0.8, 1.0):
        contrast_specs.append(("beta1_minus_beta0_q%s" % q, q, 1.0, q, 0.0))
    contrast_specs.append(("interaction_q05", 0.5, 1.0, 0.5, 0.0))  # 額外減法後處理
    contrast_specs.append(("interaction_q1", 1.0, 1.0, 1.0, 0.0))

    contrasts = {}
    for name, q_a, b_a, q_b, b_b in contrast_specs:
        if name.startswith("interaction"):
            base = "beta1_minus_beta0_q%s" % ("0.5" if name == "interaction_q05" else "1.0")
            contrast_entries = {}
            for metric in METRICS:
                delta_q = [metric_values(q_a, b_a, metric)[i] - metric_values(q_b, b_b, metric)[i]
                           for i in range(20)]
                delta_08 = [metric_values(0.8, 1.0, metric)[i] - metric_values(0.8, 0.0, metric)[i]
                            for i in range(20)]
                values = [delta_q[i] - delta_08[i] for i in range(20)]
                contrast_entries[metric] = bootstrap_summary(values)
            contrasts[name] = {"type": "interaction",
                               "formula": "(%s) - (beta1-beta0 at q=0.8)" % base,
                               "metrics": contrast_entries}
        else:
            contrast_entries = {}
            for metric in METRICS:
                values = [metric_values(q_a, b_a, metric)[i] - metric_values(q_b, b_b, metric)[i]
                          for i in range(20)]
                contrast_entries[metric] = bootstrap_summary(values)
            contrasts[name] = {"type": "q_contrast" if name.startswith("q") else "beta_contrast",
                               "formula": "%s (metric at (q=%s,beta=%s)) minus (q=%s,beta=%s)"
                                          % (name, q_a, b_a, q_b, b_b),
                               "metrics": contrast_entries}

    condition_distributions = {}
    for q in (0.5, 0.8, 1.0):
        condition_distributions[str(q)] = {}
        for beta in BETAS:
            choices = [1 if block_metrics[seed][q][beta]["b_hit"] else 0 for seed in SEEDS]
            condition_distributions[str(q)][str(beta)] = {
                "b_hit_count": sum(choices),
                "b_hit_rate": sum(choices) / 20.0,
                "mean_loss": sum(block_metrics[seed][q][beta]["loss"] for seed in SEEDS) / 20.0,
                "mean_B_vote_share": sum(block_metrics[seed][q][beta]["B_vote_share"] for seed in SEEDS) / 20.0,
                "mean_mean_b": sum(block_metrics[seed][q][beta]["mean_b"] for seed in SEEDS) / 20.0,
            }

    analysis = {
        "schema": "information-feedback-q-sensitivity-analysis/1.0",
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "primary_metric": "final_B_vote_share",
        "metrics": METRICS,
        "bootstrap": {"replicates": 10000, "seed": 20261112,
                      "sampling": "repeated random.Random.choice over range(20); shared index vectors across all metrics and contrasts",
                      "percentiles": [2.5, 97.5], "interpolation": "linear"},
        "no_p_value_claim": True,
        "no_multiplicity_correction": True,
        "contrasts": contrasts,
        "condition_distributions": condition_distributions,
        "unit": "one complete 120-person group per condition; 20 seed blocks, never 120 independent samples",
    }
    (BATCH_DIR / "analysis.json").write_text(
        json.dumps(analysis, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    # paired-results：逐 seed 原值與全部差
    paired = {"schema": "information-feedback-q-sensitivity-paired/1.0", "blocks": []}
    for seed in SEEDS:
        block = {"seed": seed, "per_condition": {}, "contrasts": {}}
        for q in (0.5, 0.8, 1.0):
            for beta in BETAS:
                block["per_condition"]["q%s_beta%g" % (q, beta)] = block_metrics[seed][q][beta]
        for name, q_a, b_a, q_b, b_b in contrast_specs:
            if name.startswith("interaction"):
                continue
            block["contrasts"][name] = {
                metric: block_metrics[seed][q_a][b_a][metric] - block_metrics[seed][q_b][b_b][metric]
                for metric in METRICS}
        block["contrasts"]["interaction_q05"] = {
            metric: block["contrasts"]["beta1_minus_beta0_q0.5"][metric] - block["contrasts"]["beta1_minus_beta0_q0.8"][metric]
            for metric in METRICS}
        block["contrasts"]["interaction_q1"] = {
            metric: block["contrasts"]["beta1_minus_beta0_q1.0"][metric] - block["contrasts"]["beta1_minus_beta0_q0.8"][metric]
            for metric in METRICS}
        paired["blocks"].append(block)
    (BATCH_DIR / "paired-results.json").write_text(
        json.dumps(paired, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    # results：80 新 + 40 引用
    reused_entries = []
    for rec in old_results["runs"]:
        reused_entries.append({
            "seed": rec["seed"], "beta": rec["beta"], "q": Q_REUSED,
            "label": rec["label"], "reused": True,
            "source_directory": str(OLD_DIR), "trace_path": rec["trace_path"],
            "gzip_sha256": rec["gzip_sha256"], "raw_json_sha256": rec["raw_json_sha256"],
            "function_status": rec["function_status"],
            "final": rec["final"], "secondary": rec["secondary"],
        })
    results = {
        "schema": "information-feedback-q-sensitivity-results/1.0",
        "experiment_id": config["experiment_id"],
        "config_sha256": config_sha256,
        "freeze_commit": FROZEN_COMMIT,
        "started_at": started,
        "finished_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "new_runs": NEW_RUN_SUMMARIES,
        "reused_runs": reused_entries,
        "totals": {"new_runs": len(NEW_RUN_SUMMARIES),
                   "reused_runs": len(reused_entries),
                   "new_traces": sum(1 for r in NEW_RUN_SUMMARIES if r.get("trace_path")),
                   "new_messages": total_new_messages,
                   "new_state_rows_including_t0": total_new_rows,
                   "failed_runs": failed_runs},
    }
    (BATCH_DIR / "results.json").write_text(
        json.dumps(results, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    overall = "pass" if not FAILED else "fail"
    code = 0 if not FAILED else 1
    manifest = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "experiment_id": config["experiment_id"],
        "frozen": {"config_sha256": FROZEN_CONFIG_SHA256, "freeze_commit": FROZEN_COMMIT,
                   "model_sha256": config["model"]["sha256"],
                   "material_sha256": config["material"]["sha256"],
                   "base_config_sha256": config["base_config"]["sha256"],
                   "approval_status": config["approval_status"]},
        "hashes_before": hashes_before,
        "hashes_after": hashes_after,
        "metadata_override": (
            "top-level technical_probe set to False and experiment_id/config_sha256/"
            "freeze_commit added per new trace; no mechanism or state fields modified."
        ),
        "reuse_note": "q=0.8 reuses the frozen 40 v1 traces (verified by hash); not re-run, not counted as new samples.",
        "function_call_note": "new runs call run_simulation directly; function_status records ok/exception. subprocess exit code of this batch script is recorded by the wrapper.",
        "unittest": json.loads((BATCH_DIR / "79test.command.json").read_text(encoding="utf-8")),
        "checks": CHECKS,
        "failed_checks": FAILED,
        "block_results": block_results,
        "overall": overall,
        "batch_exit_code": code,
        "batch_script_sha256": sha256_file(Path(__file__)),
    }
    (BATCH_DIR / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print("Q_BATCH: overall=%s failed=%d total_checks=%d" % (overall, len(FAILED), len(CHECKS)))
    print("Q_BATCH: new_runs=%d traces=%d new_messages=%d new_rows=%d failed_runs=%d" % (
        len(NEW_RUN_SUMMARIES), sum(1 for r in NEW_RUN_SUMMARIES if r.get("trace_path")),
        total_new_messages, total_new_rows, failed_runs))
    for name in FAILED:
        print("FAILED:", name)
    return code


if __name__ == "__main__":
    sys.exit(main())
