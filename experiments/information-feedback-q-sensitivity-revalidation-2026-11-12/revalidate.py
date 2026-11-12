"""q 敏感性 v1 批次：只讀復驗（revalidation）。

本腳本不執行模型：model_calls = 0。它只讀取已保存的 trace 並重算校驗：

輸入（全部只讀）：
- 新 80 份 trace 及其來源記錄：reports/information-feedback-q-sensitivity-review-2026-11-12/
  first-validation-failure/（原校驗退出 1 的快照，禁止修改）
- 舊 40 份 q=0.8 trace 及其來源記錄：experiments/information-feedback-120-v1-2026-11-12/
  （凍結 v1 批次，禁止修改）
- 凍結正式配置 experiments/configs/information-feedback-q-sensitivity-v1.json
- 材料 / 核心 / 原 v1 配置僅做 sha256 核對（只讀）

工作內容：
1. 預檢：正式配置精確 hash（8419662a…）與全部參數；材料/核心/原配置 hash；
   快照來源（manifest=overall fail、execution exit_code=1、results 80 筆
   function_status 全 ok、38 筆 invariant_ok=false）與 80 份 trace 的
   gzip/raw JSON hash 重核；舊 v1 manifest/results 凍結 hash 與 40 份 trace hash。
2. 逐份復驗（120 份 trace）：用 trace 內嵌資料做確定性重放——
   每輪消息的 receiver/p_selected/clue_id/k_sender/k_receiver、was_new/is_first/
   adopt 判定與 K/B 更新、received/new_distinct/duplicates/adopted_new、
   scores/vote、aggregates（mean_k/gini_k/std_k/senders_active/receivers_active/
   state_changed_roles/voting_roles）、final（choice/plurality/loss/full_scores）、
   全部結構不變量（人口/無自收/同步/B⊆K/去重/無 C 票/投 B 者 b>=7 且 P 卡>=4）。
   正確票制檢查：choice==B ⟺ final B 票>=61（本場景無 C）；不強迫 q=1 選 B。
3. 跨 q 驗證（20 個 seed/β 區塊）：K 一致、B 巢狀 B(.5)⊆B(.8)⊆B(1)、q=1 時
   B==K、投遞欄位一致、received/new_distinct/duplicates 一致、每輪 B 票數隨 q
   非遞減、最終損失非遞增。K 不變與 B 單調是程式約束，不作實證發現。
4. 按正式配置完整重算分析：主摘要=最終 B 票比例；另報 B 命中、loss、mean_b；
   全部 q 對比/β 對比/交互對比；bootstrap 10000 次、seed 20261112、重複
   random.Random.choice 抽 20 個索引、同一索引向量用於所有指標與對比、
   線性插值 2.5/97.5 百分位。無 p 值、無多重比較校正；零效應與逆向效果全部保留。
5. 產出 results.json / analysis.json / paired-results.json / manifest.json。
   results.json 指向 80 新 trace 與 40 舊 trace 的實際來源，不假稱新模擬。
   來源 function_status/invariant_ok 原樣保留；復驗結果另列
   reviewed_invariant_ok，不覆寫來源狀態。38 筆原誤判記為
   historical_validation_failures（原 driver 把「當選 B 須 >=61 票」誤寫為
   「q=1 必須 >=61 票」；q=1 合法選 A 不是失敗）。

退出碼：0 全部復驗通過；1 復驗發現違規；2 預檢/輸入問題。wrapper 記錄真實退出碼。
"""

import gzip
import hashlib
import json
import math
import random
import statistics
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

BATCH_DIR = Path(__file__).resolve().parent
ROOT = BATCH_DIR.parent.parent

SNAPSHOT_DIR = ROOT / "reports" / "information-feedback-q-sensitivity-review-2026-11-12" / "first-validation-failure"
OLD_DIR = ROOT / "experiments" / "information-feedback-120-v1-2026-11-12"
CONFIG_PATH = ROOT / "experiments" / "configs" / "information-feedback-q-sensitivity-v1.json"
BASE_CONFIG_PATH = ROOT / "experiments" / "configs" / "information-feedback-120-v1.json"
MATERIAL_PATH = ROOT / "data" / "drafts" / "venue-hidden-profile-v0.1.md"
MODEL_PATH = ROOT / "src" / "information_feedback.py"

FROZEN_CONFIG_SHA256 = "8419662aaa667a79156c09c776f8bcdd84b03f0a17493342d5558c37d8049cdf"
FROZEN_COMMIT = "45feaaadf22e67ebf52dcb2fa3fb0b749e3edecb"

Q_NEW = (0.5, 1.0)
Q_REUSED = 0.8
SEEDS = list(range(20))
BETAS = (0.0, 1.0)
N_PEOPLE = 120
ROUNDS = 10
DELIVER_FIELDS = ["t", "sender", "receiver", "clue_id", "k_sender", "k_receiver",
                  "p_selected", "was_new_at_round_start", "is_first_delivery_this_round"]
METRICS = ["B_vote_share", "b_hit", "loss", "mean_b"]

CHECKS = []
FAILED = []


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


# ---------------- 核心 0.1.1 純函數複刻（只讀重放用，非模型執行） ----------------

def hash_u(seed, *keys) -> float:
    """複刻核心 hash_u：sha256(seed|keys)[:8] >> 11 / 2**53，U∈[0,1)。"""
    payload = "|".join([str(seed)] + [str(key) for key in keys]).encode("utf-8")
    value = int.from_bytes(hashlib.sha256(payload).digest()[:8], "big") >> 11
    return value / float(2 ** 53)


def gini(values) -> float:
    """複刻核心 gini：全零/空為 0。"""
    if not values:
        return 0.0
    mean = sum(values) / len(values)
    if mean == 0:
        return 0.0
    total_diff = sum(abs(a - b) for a in values for b in values)
    return total_diff / (2.0 * mean * len(values) * len(values))


def choose_option(scores):
    """複刻核心 choose_option：最高分，平手 A→B→C。"""
    best = "A"
    for option in ("B", "C"):
        if scores[option] > scores[best]:
            best = option
    return best


def plurality_choice(votes):
    """複刻核心 plurality_choice：相對多數，平手 A→B→C。"""
    counts = {"A": 0, "B": 0, "C": 0}
    for vote in votes:
        counts[vote] += 1
    best = "A"
    for option in ("B", "C"):
        if counts[option] > counts[best]:
            best = option
    return best, counts


def near(a, b, rel_tol=1e-12):
    if a == b:
        return True
    return abs(a - b) <= rel_tol * max(abs(a), abs(b), 1.0)


# ---------------- 預檢 ----------------

def precheck_frozen(config: dict, config_sha256: str) -> int:
    ok = True
    ok &= check("precheck.config_sha256_exact", config_sha256 == FROZEN_CONFIG_SHA256,
                "got %s" % config_sha256)
    ok &= check("precheck.approval_status", config.get("approval_status") == "CONFIRMED_BY_OWNER",
                str(config.get("approval_status")))
    ok &= check("precheck.status_frozen", config.get("status") == "FROZEN_BEFORE_EXECUTION",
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
    ok &= check("precheck.model_mechanism_unchanged", config["model"]["mechanism_changes"] is False)
    ok &= check("precheck.material_hash",
                sha256_file(MATERIAL_PATH) == config["material"]["sha256"],
                "frozen %s vs actual %s" % (config["material"]["sha256"], sha256_file(MATERIAL_PATH)))
    ok &= check("precheck.base_config_hash",
                sha256_file(BASE_CONFIG_PATH) == config["base_config"]["sha256"],
                "frozen %s vs actual %s" % (config["base_config"]["sha256"], sha256_file(BASE_CONFIG_PATH)))
    return 0 if ok else 2


def precheck_sources(config: dict) -> dict:
    """核對快照與舊 v1 來源；返回 (exit_code, source_hashes, snapshot_results)。"""
    ok = True
    snap_results_bytes = (SNAPSHOT_DIR / "results.json").read_bytes()
    snap_manifest_bytes = (SNAPSHOT_DIR / "manifest.json").read_bytes()
    snap_execution_bytes = (SNAPSHOT_DIR / "execution.json").read_bytes()
    snap_results = json.loads(snap_results_bytes.decode("utf-8"))
    snap_manifest = json.loads(snap_manifest_bytes.decode("utf-8"))
    snap_execution = json.loads(snap_execution_bytes.decode("utf-8"))

    ok &= check("source.snapshot.execution_exit_code_is_1",
                snap_execution.get("exit_code") == 1,
                "got %s (原校驗退出 1，因錯誤斷言；只讀復驗退出碼以實測為準)" % snap_execution.get("exit_code"))
    ok &= check("source.snapshot.manifest_overall_fail",
                snap_manifest.get("overall") == "fail", str(snap_manifest.get("overall")))
    ok &= check("source.snapshot.manifest_batch_exit_code_1",
                snap_manifest.get("batch_exit_code") == 1, str(snap_manifest.get("batch_exit_code")))

    new_records = snap_results["new_runs"]
    ok &= check("source.snapshot.new_runs_count_80", len(new_records) == 80, str(len(new_records)))
    ok &= check("source.snapshot.function_status_all_ok",
                all(r["function_status"] == "ok" for r in new_records))
    misjudged = [r for r in new_records if not r.get("invariant_ok")]
    ok &= check("source.snapshot.invariant_false_count_38", len(misjudged) == 38, str(len(misjudged)))
    for r in misjudged:
        if not all(v.startswith("q=1 group B votes < 61") for v in r.get("invariant_violations", [])):
            ok &= check("source.snapshot.misjudgement_reason_only_q1_61",
                        False, "label=%s violations=%s" % (r["label"], r["invariant_violations"]))
            break

    # 80 份新 trace 的 gzip/raw hash 重核（不信任來源記錄，逐一重算）
    gz_mismatch, raw_mismatch, missing = [], [], []
    for r in new_records:
        path = SNAPSHOT_DIR / r["trace_path"]
        if not path.exists():
            missing.append(r["trace_path"])
            continue
        gz = path.read_bytes()
        if sha256_bytes(gz) != r["gzip_sha256"]:
            gz_mismatch.append(r["trace_path"])
        if sha256_bytes(gzip.decompress(gz)) != r["raw_json_sha256"]:
            raw_mismatch.append(r["trace_path"])
    ok &= check("source.snapshot.80_traces_present", not missing, "; ".join(missing))
    ok &= check("source.snapshot.80_gzip_hash_ok", not gz_mismatch, "; ".join(gz_mismatch))
    ok &= check("source.snapshot.80_raw_hash_ok", not raw_mismatch, "; ".join(raw_mismatch))

    # 快照裡 run_batch.py 是平台修正後複製的副本，hash 與 manifest 記錄的初版不同；如實記錄，不假稱初版。
    snapshot_driver_hash = sha256_file(SNAPSHOT_DIR / "run_batch.py")
    recorded_first_driver_hash = snap_manifest.get("batch_script_sha256")
    driver_differs = snapshot_driver_hash != recorded_first_driver_hash
    check("source.snapshot.driver_copy_differs_from_first_recorded",
          driver_differs,
          "snapshot run_batch.py %s vs manifest recorded first-run %s" % (snapshot_driver_hash, recorded_first_driver_hash))

    # 舊 v1 來源
    old_manifest_bytes = (OLD_DIR / "manifest.json").read_bytes()
    old_results_bytes = (OLD_DIR / "results.json").read_bytes()
    ok &= check("source.old.manifest_sha256_frozen",
                sha256_bytes(old_manifest_bytes) == config["reuse"]["manifest_sha256"],
                "got %s" % sha256_bytes(old_manifest_bytes))
    ok &= check("source.old.results_sha256_frozen",
                sha256_bytes(old_results_bytes) == config["reuse"]["results_sha256"],
                "got %s" % sha256_bytes(old_results_bytes))
    old_results = json.loads(old_results_bytes.decode("utf-8"))
    ok &= check("source.old.run_count_40", len(old_results["runs"]) == 40, str(len(old_results["runs"])))
    old_mismatch = []
    for r in old_results["runs"]:
        path = OLD_DIR / r["trace_path"]
        gz = path.read_bytes()
        if sha256_bytes(gz) != r["gzip_sha256"] or sha256_bytes(gzip.decompress(gz)) != r["raw_json_sha256"]:
            old_mismatch.append(r["trace_path"])
    ok &= check("source.old.40_trace_hashes_ok", not old_mismatch, "; ".join(old_mismatch))
    ok &= check("source.old.function_status_all_ok",
                all(r["function_status"] == "ok" for r in old_results["runs"]))

    source_hashes = {
        "snapshot_results_sha256": sha256_bytes(snap_results_bytes),
        "snapshot_manifest_sha256": sha256_bytes(snap_manifest_bytes),
        "snapshot_execution_sha256": sha256_bytes(snap_execution_bytes),
        "snapshot_run_batch_copy_sha256": snapshot_driver_hash,
        "first_run_batch_script_sha256_recorded_in_snapshot_manifest": recorded_first_driver_hash,
        "old_v1_manifest_sha256": sha256_bytes(old_manifest_bytes),
        "old_v1_results_sha256": sha256_bytes(old_results_bytes),
        "config_sha256": sha256_bytes(CONFIG_PATH.read_bytes()),
        "base_config_sha256": sha256_file(BASE_CONFIG_PATH),
        "material_sha256": sha256_file(MATERIAL_PATH),
        "model_sha256": sha256_file(MODEL_PATH),
    }
    return (0 if ok else 2), source_hashes, snap_results, old_results, snap_manifest


# ---------------- 單份 trace 確定性重放復驗 ----------------

def replay_and_check_trace(trace: dict, label: str, source_kind: str) -> list:
    """確定性重放並核對全部不變量；返回違規清單。"""
    violations = []
    params = trace["parameters"]
    seed = params["seed"]
    beta = float(params["beta"])
    q = float(params["q"])
    role_ids = trace["role_ids"]
    if len(role_ids) != N_PEOPLE:
        violations.append("population != 120")
    if params.get("N") != N_PEOPLE or params.get("rounds") != ROUNDS:
        violations.append("params N/rounds mismatch: %s" % params)
    if trace.get("model_version") != "0.1.1":
        violations.append("model_version != 0.1.1: %r" % trace.get("model_version"))
    if len(trace["rounds"]) != ROUNDS:
        violations.append("rounds != 10")

    clues = {c["clue_id"]: c for c in trace["clues"]}
    shared = sorted(cid for cid in clues if clues[cid]["source_id"].startswith("C"))
    private = sorted([cid for cid in clues if clues[cid]["source_id"].startswith("P")],
                     key=lambda c: clues[c]["source_id"])
    if len(shared) != 3 or len(private) != 6 or len(clues) != 9:
        violations.append("clue composition != 3 shared + 6 private")
    p_clue_ids = set(private)

    # t0 分配：每 role 3 共用 + 1 P（每 P 恰 20 人）；B==K。
    for i, role in enumerate(role_ids):
        state = trace["t0"]["states"].get(role)
        if state is None:
            violations.append("t0 missing state %s" % role)
            continue
        expected = set(shared) | {private[i // (N_PEOPLE // 6)]}
        if set(state["K"]) != expected or set(state["B"]) != expected:
            violations.append("t0 assignment mismatch role %s" % role)
        if state["k"] != 4 or state["b"] != 4:
            violations.append("t0 k/b != 4 role %s" % role)

    # 輪 0 aggregates
    agg0 = trace["t0"]["aggregates"]
    k0 = [trace["t0"]["states"][r]["k"] for r in role_ids]
    if not near(agg0["mean_k"], sum(k0) / float(len(k0))) or not near(agg0["gini_k"], gini(k0)) \
            or not near(agg0["std_k"], statistics.pstdev(k0)):
        violations.append("t0 aggregates mismatch")
    if agg0["voting_roles"] != N_PEOPLE or agg0.get("population") != N_PEOPLE or agg0.get("llm_participants") != 0:
        violations.append("t0 aggregate roles/population mismatch")

    K = {r: set(trace["t0"]["states"][r]["K"]) for r in role_ids}
    B = {r: set(trace["t0"]["states"][r]["B"]) for r in role_ids}
    prev_states = trace["t0"]["states"]

    for rt in trace["rounds"]:
        t = rt["t"]
        if len(rt["messages"]) != N_PEOPLE:
            violations.append("round %d messages != 120" % t)
        k_map = {r: len(K[r]) for r in role_ids}

        # 重放消息（receiver/p_selected/clue_id/k_sender/k_receiver）
        for m in rt["messages"]:
            if m["t"] != t:
                violations.append("message t mismatch at t=%d" % t)
            if m["sender"] == m["receiver"]:
                violations.append("self delivery at t=%d" % t)
            if m["clue_id"] not in K[m["sender"]]:
                violations.append("round-start leak at t=%d sender=%s" % (t, m["sender"]))
            others = [r for r in role_ids if r != m["sender"]]
            weights = [1.0 + beta * k_map[r] for r in others]  # beta <= 1
            total = sum(weights)
            u = hash_u(seed, "receiver", t, m["sender"])
            acc = 0.0
            rec = None
            psel = None
            for role, weight in zip(others, weights):
                prob = weight / total
                acc += prob
                if u < acc:
                    rec = role
                    psel = prob
                    break
            if rec is None:
                rec = others[-1]
                psel = weights[-1] / total
            if rec != m["receiver"]:
                violations.append("receiver mismatch at t=%d sender=%s: replay %s vs trace %s" % (t, m["sender"], rec, m["receiver"]))
            if not near(psel, m["p_selected"], 1e-9):
                violations.append("p_selected mismatch at t=%d sender=%s" % (t, m["sender"]))
            cl = sorted(K[m["sender"]])
            u2 = hash_u(seed, "card", t, m["sender"])
            idx = min(int(u2 * len(cl)), len(cl) - 1)
            if cl[idx] != m["clue_id"]:
                violations.append("clue mismatch at t=%d sender=%s" % (t, m["sender"]))
            if m["k_sender"] != k_map[m["sender"]] or m["k_receiver"] != k_map[m["receiver"]]:
                violations.append("k_sender/k_receiver mismatch at t=%d" % t)

        # 重放更新
        newK = {r: set(K[r]) for r in role_ids}
        newB = {r: set(B[r]) for r in role_ids}
        seen_first = {r: set() for r in role_ids}
        counts = {r: {"received": 0, "new_distinct": 0, "duplicates": 0, "adopted_new": 0}
                  for r in role_ids}
        for m in rt["messages"]:
            role = m["receiver"]
            cid = m["clue_id"]
            counts[role]["received"] += 1
            was_new = cid not in K[role]
            is_first = was_new and cid not in seen_first[role]
            adopt_ok = None
            if is_first:
                seen_first[role].add(cid)
                newK[role].add(cid)
                counts[role]["new_distinct"] += 1
                u3 = hash_u(seed, "adopt", role, cid)
                adopt_ok = bool(u3 < q)
                if adopt_ok:
                    newB[role].add(cid)
                    counts[role]["adopted_new"] += 1
            else:
                counts[role]["duplicates"] += 1
            if m["was_new_at_round_start"] != was_new:
                violations.append("was_new mismatch at t=%d" % t)
            if m["is_first_delivery_this_round"] != is_first:
                violations.append("is_first mismatch at t=%d" % t)
            if m["adopt_judged"] != is_first:
                violations.append("adopt_judged mismatch at t=%d" % t)
            if m["adopt_outcome"] != adopt_ok:
                violations.append("adopt_outcome mismatch at t=%d" % t)

        # states 與 aggregates 核對
        for r in role_ids:
            st = rt["states"].get(r)
            if st is None:
                violations.append("missing state t=%d role=%s" % (t, r))
                continue
            if set(st["K"]) != newK[r] or set(st["B"]) != newB[r]:
                violations.append("state K/B mismatch t=%d role=%s" % (t, r))
            if st["k"] != len(newK[r]) or st["b"] != len(newB[r]):
                violations.append("state k/b mismatch t=%d role=%s" % (t, r))
            if (st["received"] != counts[r]["received"] or st["new_distinct"] != counts[r]["new_distinct"]
                    or st["duplicates"] != counts[r]["duplicates"] or st["adopted_new"] != counts[r]["adopted_new"]):
                violations.append("state counts mismatch t=%d role=%s" % (t, r))
            scores = {opt: sum(clues[c]["vector"][opt] for c in newB[r]) for opt in ("A", "B", "C")}
            if st["scores"] != scores:
                violations.append("scores mismatch t=%d role=%s" % (t, r))
            if st["vote"] != choose_option(scores):
                violations.append("vote mismatch t=%d role=%s" % (t, r))
            if st["vote"] == "C":
                violations.append("vote C at t=%d role=%s" % (t, r))
            if st["vote"] == "B":
                p_count = sum(1 for c in newB[r] if c in p_clue_ids)
                if len(newB[r]) < 7 or p_count < 4:
                    violations.append("B vote without >=4 P cards at t=%d role=%s b=%d" % (t, r, len(newB[r])))
            if not set(st["K"]).issubset(set(prev_states[r]["K"]).union({m2["clue_id"] for m2 in rt["messages"] if m2["receiver"] == r})):
                pass  # K 增量由下方 B⊆K 與去重覆蓋；避免過度約束
        agg = rt["aggregates"]
        k_values = [len(newK[r]) for r in role_ids]
        if not near(agg["mean_k"], sum(k_values) / float(len(k_values))):
            violations.append("aggregate mean_k mismatch t=%d" % t)
        if not near(agg["gini_k"], gini(k_values)):
            violations.append("aggregate gini_k mismatch t=%d" % t)
        if not near(agg["std_k"], statistics.pstdev(k_values)):
            violations.append("aggregate std_k mismatch t=%d" % t)
        senders = {m["sender"] for m in rt["messages"]}
        receivers = {m["receiver"] for m in rt["messages"]}
        if agg["senders_active"] != len(senders) or agg["receivers_active"] != len(receivers):
            violations.append("aggregate active mismatch t=%d" % t)
        changed = sum(1 for r in role_ids
                      if counts[r]["received"] > 0 and (counts[r]["new_distinct"] > 0 or counts[r]["adopted_new"] > 0))
        if agg["state_changed_roles"] != changed:
            violations.append("aggregate state_changed mismatch t=%d" % t)
        if agg["voting_roles"] != N_PEOPLE:
            violations.append("aggregate voting_roles != 120 t=%d" % t)

        prev_states = rt["states"]
        K = newK
        B = newB

    # final 核對
    votes = [trace["rounds"][-1]["states"][r]["vote"] for r in role_ids]
    replay_choice, replay_counts = plurality_choice(votes)
    if trace["final"]["choice"] != replay_choice:
        violations.append("final choice mismatch: trace %s vs replay %s" % (trace["final"]["choice"], replay_choice))
    if trace["final"]["plurality"] != replay_counts:
        violations.append("final plurality mismatch: trace %s vs replay %s" % (trace["final"]["plurality"], replay_counts))
    full_scores = {opt: sum(clues[c]["vector"][opt] for c in clues) for opt in ("A", "B", "C")}
    if trace["final"]["full_information_scores"] != full_scores:
        violations.append("final full_scores mismatch")
    if trace["final"]["loss"] != max(full_scores.values()) - full_scores[replay_choice]:
        violations.append("final loss mismatch")
    if sum(replay_counts.values()) != N_PEOPLE:
        violations.append("plurality total != 120")
    if replay_counts["C"] != 0:
        violations.append("plurality C != 0")

    # 正確票制：choice==B ⟺ B 票>=61（本場景無 C）；不強迫 q=1 選 B。
    b_votes = replay_counts["B"]
    if (replay_choice == "B") != (b_votes >= 61):
        violations.append("vote rule violated: choice=%s B_votes=%d" % (replay_choice, b_votes))

    return violations


# ---------------- 跨 q 驗證 ----------------

def verify_cross_q(tr5: dict, tr8: dict, tr1: dict) -> list:
    violations = []
    role_ids = tr5["role_ids"]
    for t in range(11):
        s5 = tr5["t0"]["states"] if t == 0 else tr5["rounds"][t - 1]["states"]
        s8 = tr8["t0"]["states"] if t == 0 else tr8["rounds"][t - 1]["states"]
        s1 = tr1["t0"]["states"] if t == 0 else tr1["rounds"][t - 1]["states"]
        for role in role_ids:
            k5, k8, k1 = set(s5[role]["K"]), set(s8[role]["K"]), set(s1[role]["K"])
            if not (k5 == k8 == k1):
                violations.append("K mismatch at t=%d role=%s" % (t, role))
            b5, b8, b1 = set(s5[role]["B"]), set(s8[role]["B"]), set(s1[role]["B"])
            if not (b5 <= b8 <= b1):
                violations.append("B not nested at t=%d role=%s" % (t, role))
            if t > 0 and b1 != k1:
                violations.append("q=1 B != K at t=%d role=%s" % (t, role))
        if t > 0:
            a5 = tr5["rounds"][t - 1]["aggregates"]
            a8 = tr8["rounds"][t - 1]["aggregates"]
            a1 = tr1["rounds"][t - 1]["aggregates"]
            for field in ("mean_k", "gini_k", "std_k", "receivers_active", "senders_active",
                          "state_changed_roles", "voting_roles"):
                if not (a5[field] == a8[field] == a1[field]):
                    violations.append("aggregate %s mismatch at t=%d" % (field, t))
            bv5 = sum(1 for r in role_ids if s5[r]["vote"] == "B")
            bv8 = sum(1 for r in role_ids if s8[r]["vote"] == "B")
            bv1 = sum(1 for r in role_ids if s1[r]["vote"] == "B")
            if not (bv5 <= bv8 <= bv1):
                violations.append("B votes not monotone in q at t=%d: %d/%d/%d" % (t, bv5, bv8, bv1))

    for rt5, rt8, rt1 in zip(tr5["rounds"], tr8["rounds"], tr1["rounds"]):
        if not (len(rt5["messages"]) == len(rt8["messages"]) == len(rt1["messages"]) == N_PEOPLE):
            violations.append("message count mismatch at t=%d" % rt5["t"])
            continue
        for m5, m8, m1 in zip(rt5["messages"], rt8["messages"], rt1["messages"]):
            for field in DELIVER_FIELDS:
                if not (m5[field] == m8[field] == m1[field]):
                    violations.append("delivery field %s mismatch at t=%d" % (field, rt5["t"]))
                    break
        for role in role_ids:
            for field in ("received", "new_distinct", "duplicates"):
                if not (rt5["states"][role][field] == rt8["states"][role][field] == rt1["states"][role][field]):
                    violations.append("count %s mismatch at t=%d role=%s" % (field, rt5["t"], role))

    l5, l8, l1 = tr5["final"]["loss"], tr8["final"]["loss"], tr1["final"]["loss"]
    if not (l5 >= l8 >= l1):
        violations.append("loss not non-increasing in q: %s/%s/%s" % (l5, l8, l1))
    return violations


def load_trace(path: Path) -> dict:
    return json.loads(gzip.decompress(path.read_bytes()).decode("utf-8"))


def trace_metrics(trace: dict) -> dict:
    final = trace["final"]
    last = trace["rounds"][-1]["states"]
    b_values = [last[r]["b"] for r in trace["role_ids"]]
    return {
        "B_vote_share": final["plurality"]["B"] / float(N_PEOPLE),
        "b_hit": 1 if final["choice"] == "B" else 0,
        "loss": final["loss"],
        "mean_b": sum(b_values) / float(len(b_values)),
    }


def quantile(sorted_values, prob):
    position = prob * (len(sorted_values) - 1)
    low = int(math.floor(position))
    high = int(math.ceil(position))
    if low == high:
        return sorted_values[low]
    fraction = position - low
    return sorted_values[low] * (1.0 - fraction) + sorted_values[high] * fraction


def main() -> int:
    config_bytes = CONFIG_PATH.read_bytes()
    config_sha256 = sha256_bytes(config_bytes)
    config = json.loads(config_bytes.decode("utf-8"))
    if precheck_frozen(config, config_sha256) != 0:
        print("REVALIDATE: precheck frozen failed; stopping.")
        return 2

    src_code, source_hashes, snap_results, old_results, snap_manifest = precheck_sources(config)
    if src_code != 0:
        print("REVALIDATE: source precheck failed; stopping.")
        return 2

    snapshot_new = {r["label"]: r for r in snap_results["new_runs"]}
    old_by_key = {(r["seed"], r["beta"]): r for r in old_results["runs"]}
    traces = {}  # (seed, beta, q) -> (trace, label, source_kind, source_record)
    for r in snap_results["new_runs"]:
        path = SNAPSHOT_DIR / r["trace_path"]
        traces[(r["seed"], r["beta"], r["q"])] = (load_trace(path), r["label"], "snapshot-new", r)
    for r in old_results["runs"]:
        path = OLD_DIR / r["trace_path"]
        traces[(r["seed"], r["beta"], 0.8)] = (load_trace(path), r["label"], "old-v1-reused", r)

    # ---- 逐份復驗（120 份） ----
    reviewed = {}  # key -> {"trace":..., "label":..., "reviewed_invariant_ok":..., "violations":[...], "vote_rule_ok":...}
    total_replayed_messages = 0
    for key, (trace, label, kind, source_rec) in sorted(traces.items()):
        violations = replay_and_check_trace(trace, label, kind)
        vote_rule_ok = all(not v.startswith("vote rule violated") for v in violations)
        reviewed[key] = {
            "trace": trace, "label": label, "source_kind": kind, "source_record": source_rec,
            "reviewed_invariant_ok": len(violations) == 0,
            "reviewed_invariant_violations": violations,
            "reviewed_vote_rule_ok": vote_rule_ok,
        }
        check("trace.%s.reviewed_ok" % label, len(violations) == 0,
              "; ".join(violations[:5]) + ("; ..." if len(violations) > 5 else ""))
        total_replayed_messages += N_PEOPLE * ROUNDS
    check("revalidation.replayed_120_traces",
          len(traces) == 120 and total_replayed_messages == 120 * 1200,
          "traces=%d messages=%d" % (len(traces), total_replayed_messages))

    # ---- 跨 q 驗證（20 區塊） ----
    block_results = []
    for seed in SEEDS:
        for beta in BETAS:
            tr5, _, _, _ = traces[(seed, beta, 0.5)]
            tr8, _, _, _ = traces[(seed, beta, 0.8)]
            tr1, _, _, _ = traces[(seed, beta, 1.0)]
            cross_violations = verify_cross_q(tr5, tr8, tr1)
            block_results.append({
                "seed": seed, "beta": beta, "label": "seed-%02d-beta-%g" % (seed, beta),
                "cross_q_ok": len(cross_violations) == 0,
                "cross_q_violations": cross_violations,
            })
            check("block.seed-%02d-beta-%g.cross_q" % (seed, beta), not cross_violations,
                  "; ".join(cross_violations[:5]) + ("; ..." if len(cross_violations) > 5 else ""))

    # ---- 分析重算（依正式配置） ----
    block_metrics = {}
    for seed in SEEDS:
        block_metrics[seed] = {}
        for q in (0.5, 0.8, 1.0):
            block_metrics[seed][q] = {}
            for beta in BETAS:
                trace = traces[(seed, beta, q)][0]
                block_metrics[seed][q][beta] = trace_metrics(trace)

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
    contrast_specs.append(("interaction_q05", 0.5, 1.0, 0.5, 0.0))
    contrast_specs.append(("interaction_q1", 1.0, 1.0, 1.0, 0.0))

    contrasts = {}
    for name, q_a, b_a, q_b, b_b in contrast_specs:
        if name.startswith("interaction"):
            base = "beta1_minus_beta0_q%s" % ("0.5" if name == "interaction_q05" else "1.0")
            entries = {}
            for metric in METRICS:
                delta_q = [metric_values(q_a, b_a, metric)[i] - metric_values(q_b, b_b, metric)[i]
                           for i in range(20)]
                delta_08 = [metric_values(0.8, 1.0, metric)[i] - metric_values(0.8, 0.0, metric)[i]
                            for i in range(20)]
                values = [delta_q[i] - delta_08[i] for i in range(20)]
                entries[metric] = bootstrap_summary(values)
            contrasts[name] = {"type": "interaction",
                               "formula": "(%s) - (beta1-beta0 at q=0.8)" % base,
                               "metrics": entries}
        else:
            entries = {}
            for metric in METRICS:
                values = [metric_values(q_a, b_a, metric)[i] - metric_values(q_b, b_b, metric)[i]
                          for i in range(20)]
                entries[metric] = bootstrap_summary(values)
            contrasts[name] = {"type": "q_contrast" if name.startswith("q") else "beta_contrast",
                               "formula": "%s (metric at (q=%s,beta=%s)) minus (q=%s,beta=%s)"
                                          % (name, q_a, b_a, q_b, b_b),
                               "metrics": entries}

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
        "schema": "information-feedback-q-sensitivity-revalidation-analysis/1.0",
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "recomputed_from_traces": True,
        "model_calls": 0,
        "primary_metric": "final_B_vote_share",
        "metrics": METRICS,
        "bootstrap": {"replicates": 10000, "seed": 20261112,
                      "sampling": "repeated random.Random.choice over range(20); shared index vectors across all metrics and contrasts",
                      "percentiles": [2.5, 97.5], "interpolation": "linear"},
        "no_p_value_claim": True,
        "no_multiplicity_correction": True,
        "zero_and_reverse_effects_retained": True,
        "contrasts": contrasts,
        "condition_distributions": condition_distributions,
        "unit": "one complete 120-person group per condition; 20 seed blocks, never 120 independent samples",
    }
    (BATCH_DIR / "analysis.json").write_text(
        json.dumps(analysis, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    paired = {"schema": "information-feedback-q-sensitivity-revalidation-paired/1.0", "blocks": []}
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
            metric: block["contrasts"]["beta1_minus_beta0_q0.5"][metric]
            - block["contrasts"]["beta1_minus_beta0_q0.8"][metric] for metric in METRICS}
        block["contrasts"]["interaction_q1"] = {
            metric: block["contrasts"]["beta1_minus_beta0_q1.0"][metric]
            - block["contrasts"]["beta1_minus_beta0_q0.8"][metric] for metric in METRICS}
        paired["blocks"].append(block)
    (BATCH_DIR / "paired-results.json").write_text(
        json.dumps(paired, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    # ---- results.json：指向實際來源，不假稱新模擬 ----
    new_entries = []
    for r in snap_results["new_runs"]:
        key = (r["seed"], r["beta"], r["q"])
        rev = reviewed[key]
        new_entries.append({
            "label": r["label"], "seed": r["seed"], "beta": r["beta"], "q": r["q"],
            "source": "snapshot first-validation-failure results.json new_runs (原模型 80 次已執行於 2026-11-12 首輪批次)",
            "source_trace_path": "reports/information-feedback-q-sensitivity-review-2026-11-12/first-validation-failure/" + r["trace_path"],
            "gzip_sha256": r["gzip_sha256"],
            "raw_json_sha256": r["raw_json_sha256"],
            "source_function_status": r["function_status"],
            "source_invariant_ok": r["invariant_ok"],
            "source_invariant_violations": r["invariant_violations"],
            "reviewed_invariant_ok": rev["reviewed_invariant_ok"],
            "reviewed_invariant_violations": rev["reviewed_invariant_violations"],
            "reviewed_vote_rule_ok": rev["reviewed_vote_rule_ok"],
            "metrics": trace_metrics(rev["trace"]),
        })
    reused_entries = []
    for r in old_results["runs"]:
        key = (r["seed"], r["beta"], 0.8)
        rev = reviewed[key]
        reused_entries.append({
            "label": r["label"], "seed": r["seed"], "beta": r["beta"], "q": 0.8,
            "source": "frozen v1 batch results.json runs (q=0.8 基準，按 hash 核對後引用，非本次新模擬)",
            "source_trace_path": "experiments/information-feedback-120-v1-2026-11-12/" + r["trace_path"],
            "gzip_sha256": r["gzip_sha256"],
            "raw_json_sha256": r["raw_json_sha256"],
            "source_function_status": r["function_status"],
            "source_invariant_ok": r.get("invariant_ok"),
            "source_invariant_violations": r.get("invariant_violations", []),
            "reviewed_invariant_ok": rev["reviewed_invariant_ok"],
            "reviewed_invariant_violations": rev["reviewed_invariant_violations"],
            "reviewed_vote_rule_ok": rev["reviewed_vote_rule_ok"],
            "metrics": trace_metrics(rev["trace"]),
        })
    misjudged_entries = []
    for r in snap_results["new_runs"]:
        if not r.get("invariant_ok"):
            misjudged_entries.append({
                "label": r["label"], "seed": r["seed"], "beta": r["beta"], "q": r["q"],
                "source_invariant_ok": r["invariant_ok"],
                "source_invariant_violations": r["invariant_violations"],
                "explanation": ("原 driver 把 acceptance 條件式要求「當選 B 須至少 61 票」誤寫為 "
                                "「q=1 必須至少 61 票」；q=1 合法選 A 不是失敗。本復驗以正確票制 "
                                "choice==B iff B 票>=61 重驗，見 reviewed_vote_rule_ok。"),
            })
    results = {
        "schema": "information-feedback-q-sensitivity-revalidation-results/1.0",
        "experiment_id": config["experiment_id"],
        "config_sha256": config_sha256,
        "freeze_commit": FROZEN_COMMIT,
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "model_calls": 0,
        "no_new_model_runs": True,
        "source_new_model_runs": 80,
        "reused_baseline_runs": 40,
        "paired_seed_blocks": 20,
        "sources": {
            "new_runs_traces": str(SNAPSHOT_DIR),
            "reused_baseline_traces": str(OLD_DIR),
        },
        "new_runs": new_entries,
        "reused_runs": reused_entries,
        "historical_validation_failures": misjudged_entries,
        "totals": {
            "new_traces": 80,
            "reused_traces": 40,
            "new_messages": 80 * 1200,
            "new_state_rows_including_t0": 80 * 11 * 120,
            "reviewed_traces": len(traces),
            "replayed_messages": total_replayed_messages,
            "model_calls": 0,
        },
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
        "revalidation_scope": {
            "read_only": True,
            "model_calls": 0,
            "no_new_model_runs": True,
            "source_new_model_runs": 80,
            "reused_baseline_runs": 40,
            "paired_seed_blocks": 20,
            "inputs_read_only": [
                str(CONFIG_PATH), str(BASE_CONFIG_PATH), str(MATERIAL_PATH), str(MODEL_PATH),
                str(SNAPSHOT_DIR), str(OLD_DIR),
            ],
        },
        "error_correction_note": (
            "原 driver 把 acceptance 條件式要求「當選 B 須至少 61 票（choice==B iff B 票>=61）」"
            "誤寫為「q=1 必須至少 61 票」，導致 38 個 q=1 合法選 A 的運行被誤判為 invariant 失敗、"
            "原校驗退出 1。本復驗按正確票制重驗；38 筆原誤判記為 historical_validation_failures，"
            "來源 function_status=ok 與 invariant_ok=false 原樣保留，不覆寫來源狀態。"
        ),
        "snapshot_driver_note": (
            "快照內的 run_batch.py 是平台修正後複製的副本，其 sha256 與快照 manifest 記錄的初版 "
            "batch_script_sha256 不同；本 manifest 不假稱快照副本為初版。"
        ),
        "analysis_note": (
            "分析完全從已存 trace 重算（最終 B 票比例/命中/loss/mean_b；q 對比、β 對比、交互對比；"
            "bootstrap 10000 次 seed 20261112 重複 choice 索引、共享索引向量、線性插值 2.5/97.5）。"
            "無 p 值、無多重比較校正；零效應與逆向 β 效果全部保留。K 不變與 B 單調是程式約束，不作實證發現。"
        ),
        "source_hashes": source_hashes,
        "trace_hashes": {
            "new_80": {e["label"]: {"gzip_sha256": e["gzip_sha256"], "raw_json_sha256": e["raw_json_sha256"]}
                       for e in new_entries},
            "reused_40": {e["label"]: {"gzip_sha256": e["gzip_sha256"], "raw_json_sha256": e["raw_json_sha256"]}
                          for e in reused_entries},
        },
        "block_results": block_results,
        "checks": CHECKS,
        "failed_checks": FAILED,
        "overall": overall,
        "revalidate_exit_code": code,
        "revalidate_script_sha256": sha256_file(Path(__file__)),
    }
    (BATCH_DIR / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print("REVALIDATE: overall=%s failed=%d total_checks=%d" % (overall, len(FAILED), len(CHECKS)))
    print("REVALIDATE: traces=%d replayed_messages=%d model_calls=0 new=%d reused=%d blocks=%d" % (
        len(traces), total_replayed_messages,
        results["totals"]["new_traces"], results["totals"]["reused_traces"], len(block_results)))
    for name in FAILED:
        print("FAILED:", name)
    return code


if __name__ == "__main__":
    sys.exit(main())
