"""sim-baseline：規則角色基線的薄匯出 CLI（只讀，複用凍結核心 0.1.1）。

以已凍結的 information_feedback 核心 0.1.1（src/information_feedback.py，v1 配置
experiments/configs/information-feedback-120-v1.json）為唯一機制來源，不做任何研究
規則變更，也不改閘門、experiments/e06、星圖、歷史資料或凍結研究實作。本模組只把
run_simulation 產出的 trace 轉成三份可獨立驗證、跨進程位元組一致的檔案：

- messages.jsonl：每則訊息一行；含逐條採納回放的局部票與反饋權重前後值。
- snapshots.jsonl：每輪每角色一行；round,role,vote,m,k,received（t0 可選）。
- config.json：確定性配置、完整 Git SHA、九卡向量、全圖與初始持有、材料/規則標識。

範圍與邊界：
- 這是合成規則基線，不是科學結論、不是現實渠道證據、不是正式 120 人實驗。
- q=1 是既有敏感性/查看器資料，不屬於本基線；本基線沿用 v1 的 q=0.8。
- m＝採納 P 卡數（與查看器 _p_count 同口徑：|B ∩ 私有卡|）、k＝去重接觸卡數、
  received＝當輪收件數。
- 無第三方依賴、無 LLM 呼叫、無時間戳/輸出路徑/耗時混入輸出。

同步投票口徑（本基線明確採用）：
- 正式票只在一輪邊界產生：由該輪結束後已採納集 B 等權加總，逐角色一票；群體決策
  是最後一輪邊界的相對多數，平手依 A→B→C。
- 逐則訊息的 receiver_vote_before/after 是「確定性逐條採納回放」的局部票，不是正式
  票：按固定 sender 順序回放本輪採納決策（採納決策鍵 sha256(seed|adopt|role|clue_id)
  不含 beta，故獨立於回放順序），回放結束後的 B 必須等於凍結核心的輪末 B。
- was_new＝輪初新鮮（clue 不在接收者輪初 K）；is_first_this_round＝同輪首次送達
  （同輪同卡多份只認一次新）。兩者分開記錄，不等價。
- 反饋權重 1+βk 輪邊界生效（用輪初 k 選接收者），重複收件不增量；不聲稱每則訊息
  立即改抽樣。feedback_weight_before=1+β*輪初 k，feedback_weight_after=1+β*輪末 k。
"""

from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
import sys
from pathlib import Path

from src import information_feedback as fb

ROOT = Path(__file__).resolve().parents[1]
SCHEMA = "sim-baseline-export/0.1"
MODEL_REL = "src/information_feedback.py"
MATERIAL_REL = "data/drafts/venue-hidden-profile-v0.1.md"
DEFAULT_N = 120
DEFAULT_ROUNDS = 10
DEFAULT_Q = 0.8

MESSAGE_FIELDS = [
    "run_id", "seed", "beta", "round", "sender", "receiver", "clue_id",
    "was_new", "is_first_this_round", "adopt_judged", "adopt_outcome",
    "receiver_vote_before", "receiver_vote_after",
    "k_sender", "k_receiver", "k_receiver_after",
    "feedback_weight_before", "feedback_weight_after",
]

SNAPSHOT_FIELDS = ["round", "role", "vote", "m", "k", "received"]


def run_id_for(seed: int, beta: float, N: int, rounds: int, q: float) -> str:
    """穩定的 run_id（無時間戳、無輸出路徑）。"""
    return "sim-baseline-s%d-b%s-N%d-r%d-q%s" % (
        int(seed), ("%g" % beta), int(N), int(rounds), ("%g" % q))


def current_git_sha() -> str:
    """從專案根（worktree）取當前 HEAD 的完整 SHA。git 不可用時回報錯誤。"""
    proc = subprocess.run(
        ["git", "-C", str(ROOT), "rev-parse", "HEAD"],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False)
    if proc.returncode != 0:
        raise RuntimeError("cannot resolve git HEAD (pass --git-sha to inject): %s"
                           % proc.stderr.decode("utf-8", "replace").strip())
    sha = proc.stdout.decode("ascii").strip()
    if not sha or len(sha) != 40:
        raise RuntimeError("unexpected git HEAD sha: %r" % sha)
    return sha


def source_by_clue(trace) -> dict:
    return {c["clue_id"]: c["source_id"] for c in trace["clues"]}


def by_clue_id(trace) -> dict:
    return {c["clue_id"]: c for c in trace["clues"]}


def _p_count(clue_ids, source_map) -> int:
    """採納 P 卡數：與查看器 _p_count 同口徑。"""
    return sum(1 for cid in clue_ids if source_map[cid].startswith("P"))


def _boundary_states(trace, t):
    """輪邊界 t 的每角色狀態：t=0 為 t0；t>=1 為第 t 輪結束狀態。"""
    if t == 0:
        return trace["t0"]["states"]
    return trace["rounds"][t - 1]["states"]


def replay_round_votes(round_trace, prev_states, role_ids, by_clue):
    """確定性逐條採納回放，回傳 (vote_before, vote_after) 逐則與回放後 current_B。

    同步輪：採納決策由凍結核心逐則算好（adopt_outcome），回放僅依固定順序累加
    current_B。回放結束的 current_B 必須等於凍結核心該輪的 states[role]["B"]。
    """
    current_B = {role: set(prev_states[role]["B"]) for role in role_ids}
    pairs = []
    for message in round_trace["messages"]:
        receiver = message["receiver"]
        clue_id = message["clue_id"]
        before = set(current_B[receiver])
        vote_before = fb.choose_option(fb.compute_scores(before, by_clue))
        if message.get("adopt_outcome") is True:
            current_B[receiver].add(clue_id)
        after = set(current_B[receiver])
        vote_after = fb.choose_option(fb.compute_scores(after, by_clue))
        pairs.append((vote_before, vote_after))
    return pairs, current_B


def build_messages(trace, run_id):
    """把凍結核心 trace 的每則訊息轉成一行 dict（固定欄位順序見 MESSAGE_FIELDS）。"""
    by_clue = by_clue_id(trace)
    role_ids = trace["role_ids"]
    params = trace["parameters"]
    seed = int(params["seed"])
    beta = float(params["beta"])
    rounds = int(params["rounds"])
    rows = []
    for t in range(1, rounds + 1):
        prev_states = _boundary_states(trace, t - 1)
        round_trace = trace["rounds"][t - 1]
        pairs, replayed_B = replay_round_votes(round_trace, prev_states, role_ids, by_clue)
        # 一致性：回放後 B 必須等於凍結核心輪末 B（同步、逐條、無連鎖轉發）
        for role in role_ids:
            if replayed_B[role] != set(round_trace["states"][role]["B"]):
                raise fb.SimulationError(
                    "replay B mismatch for %s at round %d" % (role, t))
        for message, (vote_before, vote_after) in zip(round_trace["messages"], pairs):
            receiver = message["receiver"]
            k_receiver = int(message["k_receiver"])
            k_receiver_after = int(round_trace["states"][receiver]["k"])
            rows.append({
                "run_id": run_id,
                "seed": seed,
                "beta": beta,
                "round": t,
                "sender": message["sender"],
                "receiver": receiver,
                "clue_id": message["clue_id"],
                "was_new": bool(message["was_new_at_round_start"]),
                "is_first_this_round": bool(message["is_first_delivery_this_round"]),
                "adopt_judged": bool(message["adopt_judged"]),
                "adopt_outcome": message["adopt_outcome"],
                "receiver_vote_before": vote_before,
                "receiver_vote_after": vote_after,
                "k_sender": int(message["k_sender"]),
                "k_receiver": k_receiver,
                "k_receiver_after": k_receiver_after,
                "feedback_weight_before": 1.0 + beta * k_receiver,
                "feedback_weight_after": 1.0 + beta * k_receiver_after,
            })
    return rows


def build_snapshots(trace, include_t0=True):
    """每輪每角色一行快照；round,role,vote,m,k,received。"""
    src_map = source_by_clue(trace)
    role_ids = trace["role_ids"]
    rounds = int(trace["parameters"]["rounds"])
    rows = []
    boundaries = [(0, trace["t0"]["states"])]
    boundaries += [(t, trace["rounds"][t - 1]["states"]) for t in range(1, rounds + 1)]
    for t, states in boundaries:
        if t == 0 and not include_t0:
            continue
        for role in role_ids:
            state = states[role]
            rows.append({
                "round": t,
                "role": role,
                "vote": state["vote"],
                "m": _p_count(state["B"], src_map),
                "k": int(state["k"]),
                "received": int(state.get("received", 0)),
            })
    return rows


def build_config(trace, run_id, git_sha, include_t0):
    """確定性配置與材料/規則標識：Git SHA、九卡向量、全圖、初始持有、口徑。"""
    params = trace["parameters"]
    N = int(params["N"])
    src_map = source_by_clue(trace)
    role_ids = trace["role_ids"]
    cards = []
    for c in sorted(trace["clues"], key=lambda x: x["clue_id"]):
        cards.append({
            "clue_id": c["clue_id"],
            "source_id": c["source_id"],
            "shared": c["source_id"].startswith("C"),
            "vector": {"A": int(c["vector"]["A"]), "B": int(c["vector"]["B"]),
                       "C": int(c["vector"]["C"])},
        })
    shared = [c["clue_id"] for c in cards if c["shared"]]
    private = [c for c in cards if not c["shared"]]
    per = N // 6
    private_groups = []
    for idx, card in enumerate(private):
        start = idx * per
        holders = [role_ids[i] for i in range(start, start + per)]
        private_groups.append({
            "clue_id": card["clue_id"],
            "source_id": card["source_id"],
            "holder_count": len(holders),
            "holder_roles": holders,
        })
    full_scores = fb.compute_scores(set(by_clue_id(trace)), by_clue_id(trace))
    return {
        "schema": SCHEMA,
        "run_id": run_id,
        "git_sha": git_sha,
        "model": {
            "path": MODEL_REL,
            "version": trace["model_version"],
            "sha256": fb.sha256_file(ROOT / MODEL_REL),
        },
        "material": {
            "path": MATERIAL_REL,
            "sha256": fb.sha256_file(ROOT / MATERIAL_REL),
        },
        "parameters": {
            "N": N,
            "rounds": int(params["rounds"]),
            "seed": int(params["seed"]),
            "beta": float(params["beta"]),
            "q": float(params["q"]),
            "test_profile": params.get("test_profile"),
            "llm_participants": 0,
        },
        "cards": cards,
        "graph": {
            "contact_pool": "complete directed, all roles except self",
            "nodes": N,
            "self_loop": False,
            "directed": True,
            "possible_directed_edges": N * (N - 1),
        },
        "initial_holdings": {
            "cards_per_role": 4,
            "initial_K_equals_B": True,
            "shared_clue_ids": shared,
            "shared_holders": "all roles",
            "shared_holder_count": N,
            "private_assignment_rule": "role index i holds private clue at group floor(i / (N/6))",
            "private_groups": private_groups,
        },
        "scoring": {
            "rule": "equal-weight sum of distinct adopted clue vectors",
            "full_information_scores": full_scores,
            "full_optimum": fb.choose_option(full_scores),
            "individual_tie_order": ["A", "B", "C"],
            "group_tie_order": ["A", "B", "C"],
            "group_vote": "one vote per role; plurality after final round boundary",
            "loss_by_choice": {
                "A": int(full_scores["B"] - full_scores["A"]),
                "B": 0,
                "C": int(full_scores["B"] - full_scores["C"]),
            },
        },
        "adoption": {
            "probability": float(params["q"]),
            "key": "sha256(seed|adopt|receiver|opaque_clue_id); high 53 bits / 2**53",
            "first_new_clue_only": True,
            "repeated_messages_retry": False,
            "only_adopted_new_ids_enter_B": True,
            "all_received_new_ids_enter_K": True,
        },
        "delivery": {
            "messages_per_sender_per_round": 1,
            "clues_per_message": 1,
            "clue_selection": "uniform over sorted sender round-start K; repeats allowed",
            "receiver_probability": "(1+beta*k_receiver)/sum_{j!=sender}(1+beta*k_j)",
            "synchronous": True,
            "self_delivery": False,
            "forward_unadopted_clues": True,
            "receive_limit": None,
            "loss_or_distortion": False,
        },
        "voting_semantics": {
            "formal_vote": "one vote per role at each round boundary from adopted B; group decision is plurality over the final round boundary",
            "local_vote": "receiver_vote_before/after are deterministic sequential adoption replay within the round; NOT the formal vote",
            "was_new": "clue not in receiver round-initial K",
            "is_first_this_round": "first delivery of that clue to receiver within the round",
            "feedback_weight": "1+beta*k is round-boundary effective; duplicate receipts do not increment k",
        },
        "output_contract": {
            "message_fields": MESSAGE_FIELDS,
            "snapshot_fields": SNAPSHOT_FIELDS,
            "include_t0": bool(include_t0),
            "deterministic": True,
            "no_timestamps": True,
            "no_output_paths": True,
            "newline": "LF",
            "encoding": "utf-8",
        },
    }


def run_export(seed, beta, output_dir, rounds=DEFAULT_ROUNDS, N=DEFAULT_N,
               q=DEFAULT_Q, git_sha=None, include_t0=True):
    """跑一次基線並把三份檔案寫入 output_dir；回傳輸出檔路徑 dict。"""
    if git_sha is None:
        git_sha = current_git_sha()
    trace = fb.run_simulation(N=N, rounds=rounds, seed=seed, beta=beta, q=q)
    run_id = run_id_for(seed, beta, N, rounds, q)
    messages = build_messages(trace, run_id)
    snapshots = build_snapshots(trace, include_t0=include_t0)
    config = build_config(trace, run_id, git_sha, include_t0)

    out = Path(output_dir)
    out.mkdir(parents=True, exist_ok=True)

    def write_jsonl(path, rows, fields):
        with open(path, "w", encoding="utf-8", newline="\n") as fh:
            for row in rows:
                # 固定欄位順序＝fields；避免 dict 插入序不穩定
                ordered = {k: row[k] for k in fields}
                fh.write(json.dumps(ordered, ensure_ascii=False, sort_keys=True,
                                    allow_nan=False, separators=(",", ":")))
                fh.write("\n")

    write_jsonl(out / "messages.jsonl", messages, MESSAGE_FIELDS)
    write_jsonl(out / "snapshots.jsonl", snapshots, SNAPSHOT_FIELDS)
    with open(out / "config.json", "w", encoding="utf-8", newline="\n") as fh:
        fh.write(json.dumps(config, ensure_ascii=False, sort_keys=True,
                            allow_nan=False, indent=2))
        fh.write("\n")
    return {
        "messages": str(out / "messages.jsonl"),
        "snapshots": str(out / "snapshots.jsonl"),
        "config": str(out / "config.json"),
    }


def main(argv=None):
    parser = argparse.ArgumentParser(
        description="规则角色基线导出（只读复用冻结核心 0.1.1，无 LLM，无时间戳）")
    parser.add_argument("--seed", type=int, required=True, help="seed >= 0")
    parser.add_argument("--beta", type=float, required=True, help="beta (0=均等, 1=回馈)")
    parser.add_argument("--output-dir", required=True, help="输出目录（创建并写入三份文件）")
    parser.add_argument("--rounds", type=int, default=DEFAULT_ROUNDS,
                        help="轮数（默认 10；--rounds 30 仅作技术性能验收）")
    parser.add_argument("--N", type=int, default=DEFAULT_N, help="人数（默认 120）")
    parser.add_argument("--q", type=float, default=DEFAULT_Q, help="采纳概率（默认 0.8）")
    parser.add_argument("--git-sha", default=None, help="注入完整 Git SHA（缺省自动取 HEAD）")
    parser.add_argument("--no-t0", action="store_true", help="快照不含 t0")
    args = parser.parse_args(argv)

    try:
        run_export(seed=args.seed, beta=args.beta, output_dir=args.output_dir,
                   rounds=args.rounds, N=args.N, q=args.q,
                   git_sha=args.git_sha, include_t0=not args.no_t0)
    except (fb.SimulationError, ValueError, OSError, RuntimeError) as exc:
        sys.stderr.write("export failed: %s\n" % exc)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
