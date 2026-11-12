"""資訊取得正回饋：最小規則核心（12 人技術探針用）。

只實作草案 docs/information-acquisition-feedback-draft.md 已批准的最小規則：
全互通自我排除、每人每輪 1 則 1 卡、β=0 vs 1、獨立採納 q=0.8，其餘沿用草案
預設僅作技術測試（12 人、10 輪、seed0、初始三共用卡+一張 P、每 P 2 人）。

範圍與邊界：
- 這是合成規則核心，不是科學結論、不是現實渠道證據、不是最終 100+ 規模實驗。
- E06 後端仍專用；本原型未接任何新場景准入器，不聲稱「證據到模擬」閉環。
- 角色只看自己的 opaque 卡 ID（clue-01..clue-09），不獲全域卡清單、最佳答案或
  稀缺性；來源 ID（C1-L1..P6-L1）、點數向量與材料 SHA256 保留在評估端。
- 只依標準庫，無第三方依賴，無 UI/框架/LLM。

確定性：所有亂數用穩定 hash 鍵控（sha256），key 含 seed 與用途；
receiving/card 抽樣鍵含 (t, sender)，採納鍵含 (receiver, clue_id)；U 嚴格在
[0,1)。角色/卡 ID 固定排序。結果 dict 不含時間戳，可完整回放。
"""

from __future__ import annotations

import hashlib
import math
import re
import statistics
from pathlib import Path
from typing import Dict, List, Optional, Set, Tuple

TRACE_SCHEMA = "information-feedback-trace/0.1"
MODEL_VERSION = "0.1.1"
PROJECT_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_MATERIAL = PROJECT_ROOT / "data" / "drafts" / "venue-hidden-profile-v0.1.md"

# Utility losses are derived from the actual parsed material at evaluation time.

_VECTOR_LINE = re.compile(
    r"^(C[1-9]|P[1-9])-L1\s*\|\s*.*?A=(\d+)、B=(\d+)、C=(\d+)。$"
)


class SimulationError(ValueError):
    """非法參數或非法輸入。"""


def _reject_bool(value, name: str) -> None:
    if isinstance(value, bool):
        raise SimulationError("%s must not be a boolean: %r" % (name, value))


def check_parameters(N, rounds, seed, beta, q) -> None:
    """型別/合法有限範圍檢查：拒絕 bool 當整數、NaN/Infinity。"""
    for name, value in (("N", N), ("rounds", rounds), ("seed", seed)):
        _reject_bool(value, name)
        if not isinstance(value, int):
            raise SimulationError("%s must be an integer, got %r" % (name, value))
        if not math.isfinite(float(value)):
            raise SimulationError("%s must be finite, got %r" % (name, value))
    if N < 6 or N % 6 != 0:
        raise SimulationError("N must be a multiple of 6 and >= 6, got %r" % N)
    if rounds < 0:
        raise SimulationError("rounds must be >= 0, got %r" % rounds)
    if seed < 0:
        raise SimulationError("seed must be >= 0, got %r" % seed)
    for name, value, lo, hi in (("beta", beta, 0.0, None), ("q", q, 0.0, 1.0)):
        _reject_bool(value, name)
        if not isinstance(value, (int, float)):
            raise SimulationError("%s must be a number, got %r" % (name, value))
        if not math.isfinite(value):
            raise SimulationError("%s must be finite, got %r" % (name, value))
        if value < lo or (hi is not None and value > hi):
            raise SimulationError("%s must be within [%s, %s], got %r" % (name, lo, hi if hi is not None else "inf", value))


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def parse_venue_vectors(material_path=None) -> Dict:
    """從合成材料精確解析 C1-L1..C3-L1 與 P1-L1..P6-L1 九個完整向量。

    返回 {"clues": [...], "by_clue_id": {...}, "material_sha256": ..., "material_path": ...}。
    檢查 ID 不重複、不缺卡（C1-C3、P1-P6 各恰好一張）。
    """
    path = Path(material_path) if material_path is not None else DEFAULT_MATERIAL
    text = path.read_text(encoding="utf-8-sig")
    found: Dict[str, Dict] = {}
    for line in text.splitlines():
        match = _VECTOR_LINE.match(line.strip())
        if not match:
            continue
        source_id = match.group(1) + "-L1"
        vector = {"A": int(match.group(2)), "B": int(match.group(3)), "C": int(match.group(4))}
        if source_id in found:
            raise SimulationError("duplicate source id in material: %s" % source_id)
        found[source_id] = {"source_id": source_id, "vector": vector}
    expected = [c + "-L1" for c in ("C1", "C2", "C3")] + [p + "-L1" for p in ("P1", "P2", "P3", "P4", "P5", "P6")]
    missing = [sid for sid in expected if sid not in found]
    if missing:
        raise SimulationError("material missing required source ids: %s" % missing)
    extra = [sid for sid in found if sid not in expected]
    if extra:
        raise SimulationError("material has unexpected source ids: %s" % extra)
    # 固定排序，opaque 卡 ID
    clue_ids = ["clue-%02d" % (i + 1) for i in range(9)]
    clues = []
    by_clue_id = {}
    for clue_id, source_id in zip(clue_ids, expected):
        entry = {
            "clue_id": clue_id,
            "source_id": source_id,
            "vector": found[source_id]["vector"],
        }
        clues.append(entry)
        by_clue_id[clue_id] = entry
    return {
        "clues": clues,
        "by_clue_id": by_clue_id,
        "material_sha256": sha256_file(path),
        "material_path": str(path),
    }


def hash_u(seed: int, *keys) -> float:
    """穩定 hash 鍵控亂數，U 嚴格在 [0,1)。不用 Python 隨機 hash。"""
    payload = "|".join([str(seed)] + [str(key) for key in keys]).encode("utf-8")
    value = int.from_bytes(hashlib.sha256(payload).digest()[:8], "big") >> 11
    return value / float(2 ** 53)


def gini(values: List[float]) -> float:
    """基尼係數；全零時為 0。"""
    if not values:
        return 0.0
    mean = sum(values) / len(values)
    if mean == 0:
        return 0.0
    total_diff = sum(abs(a - b) for a in values for b in values)
    return total_diff / (2.0 * mean * len(values) * len(values))


def compute_scores(clue_set: Set[str], by_clue_id: Dict) -> Dict[str, int]:
    scores = {"A": 0, "B": 0, "C": 0}
    for clue_id in clue_set:
        vector = by_clue_id[clue_id]["vector"]
        scores["A"] += vector["A"]
        scores["B"] += vector["B"]
        scores["C"] += vector["C"]
    return scores


def choose_option(scores: Dict[str, int]) -> str:
    """最高分方案；平手依 A→B→C 順序。"""
    best = "A"
    for option in ("B", "C"):
        if scores[option] > scores[best]:
            best = option
    return best


def plurality_choice(votes: List[str]) -> Tuple[str, Dict[str, int]]:
    """相對多數；平手依 A→B→C 順序。"""
    counts = {"A": 0, "B": 0, "C": 0}
    for vote in votes:
        counts[vote] += 1
    best = "A"
    for option in ("B", "C"):
        if counts[option] > counts[best]:
            best = option
    return best, counts


def build_initial_state(N: int, by_clue_id: Dict, test_profile: Optional[str] = None) -> Dict:
    """初始每人四卡（三共用卡 + 一張 P，每 P 分配 N/6 人），全部納入 K 與 B。

    test_profile 僅供少量測試模式：None=標準；"full-information"=全九卡全採納對照。
    """
    clue_ids = sorted(by_clue_id.keys())
    shared = [cid for cid in clue_ids if by_clue_id[cid]["source_id"].startswith("C")]
    private = [cid for cid in clue_ids if by_clue_id[cid]["source_id"].startswith("P")]
    if len(shared) != 3 or len(private) != 6:
        raise SimulationError("expected 3 shared and 6 private clues, got %d/%d" % (len(shared), len(private)))
    role_ids = ["role-%02d" % i for i in range(N)]
    K: Dict[str, Set[str]] = {}
    B: Dict[str, Set[str]] = {}
    if test_profile == "full-information":
        for role in role_ids:
            K[role] = set(clue_ids)
            B[role] = set(clue_ids)
    elif test_profile is None:
        per_private = N // 6
        for i, role in enumerate(role_ids):
            initial = set(shared) | {private[i // per_private]}
            K[role] = set(initial)
            B[role] = set(initial)
    else:
        raise SimulationError("unknown test_profile: %r" % test_profile)
    return {"role_ids": role_ids, "K": K, "B": B}


def select_receiver(seed: int, t: int, sender: str, role_ids: List[str], k_map: Dict[str, int], beta: float):
    """按 (1+βk_j)/Σ_{j≠s}(1+βk_j) 沿固定角色順序累積機率選一名接收者。

    返回 (receiver, p_selected)。U 鍵含 (seed, t, sender)，不因 β 改變。
    """
    others = [role for role in role_ids if role != sender]
    # Divide all weights by beta when beta > 1 to avoid overflow.
    # This leaves their normalized probabilities mathematically unchanged.
    weights = ([1.0 + beta * k_map[role] for role in others] if beta <= 1
               else [1.0 / beta + k_map[role] for role in others])
    total = sum(weights)
    u = hash_u(seed, "receiver", t, sender)
    acc = 0.0
    for role, weight in zip(others, weights):
        prob = weight / total
        acc += prob
        if u < acc:
            return role, prob
    return others[-1], weights[-1] / total


def select_clue(seed: int, t: int, sender: str, K_map: Dict[str, Set[str]]) -> str:
    """從 sender 輪初持有的卡均勻選一張（固定排序，可重發）。"""
    clues = sorted(K_map[sender])
    u = hash_u(seed, "card", t, sender)
    index = min(int(u * len(clues)), len(clues) - 1)
    return clues[index]


def update_after_delivery(K_map: Dict[str, Set[str]], B_map: Dict[str, Set[str]],
                          deliveries: List[Dict], q: float, seed: int) -> Dict:
    """單輪投遞後的合併更新（同步輪：只讀輪初 K/B，不連鎖轉發）。

    deliveries 每則至少含 receiver、clue_id；返回新 K/B、逐則處理結果（附
    is_first_delivery_this_round / adopt_judged / adopt_outcome）與每角色計數。
    首次新卡只以 q 試採納一次（鍵含 receiver/clue_id）；同輪同卡多份只認一次新。
    """
    new_K: Dict[str, Set[str]] = {role: set(clues) for role, clues in K_map.items()}
    new_B: Dict[str, Set[str]] = {role: set(clues) for role, clues in B_map.items()}
    seen_first: Dict[str, Set[str]] = {role: set() for role in K_map}
    counts = {role: {"received": 0, "new_distinct": 0, "duplicates": 0, "adopted_new": 0}
              for role in K_map}
    processed: List[Dict] = []
    for delivery in deliveries:
        role = delivery["receiver"]
        clue_id = delivery["clue_id"]
        counts[role]["received"] += 1
        was_new_at_round_start = clue_id not in K_map[role]
        is_first = was_new_at_round_start and clue_id not in seen_first[role]
        adopt_judged = False
        adopt_outcome = None
        if is_first:
            seen_first[role].add(clue_id)
            new_K[role].add(clue_id)
            counts[role]["new_distinct"] += 1
            adopt_judged = True
            u = hash_u(seed, "adopt", role, clue_id)
            adopt_outcome = bool(u < q)
            if adopt_outcome:
                new_B[role].add(clue_id)
                counts[role]["adopted_new"] += 1
        else:
            counts[role]["duplicates"] += 1
        entry = dict(delivery)
        entry["was_new_at_round_start"] = was_new_at_round_start
        entry["is_first_delivery_this_round"] = is_first
        entry["adopt_judged"] = adopt_judged
        entry["adopt_outcome"] = adopt_outcome
        processed.append(entry)
    return {"K": new_K, "B": new_B, "processed": processed, "counts": counts}


def _person_state(role: str, K: Dict, B: Dict, by_clue_id: Dict,
                  counts: Optional[Dict] = None) -> Dict:
    clue_set = K[role]
    adopted_set = B[role]
    scores = compute_scores(adopted_set, by_clue_id)
    state = {
        "role": role,
        "k": len(clue_set),
        "b": len(adopted_set),
        "K": sorted(clue_set),
        "B": sorted(adopted_set),
        "received": 0,
        "new_distinct": 0,
        "duplicates": 0,
        "adopted_new": 0,
        "scores": scores,
        "vote": choose_option(scores),
    }
    if counts and role in counts:
        state["received"] = counts[role]["received"]
        state["new_distinct"] = counts[role]["new_distinct"]
        state["duplicates"] = counts[role]["duplicates"]
        state["adopted_new"] = counts[role]["adopted_new"]
    return state


def run_simulation(N: int = 12, rounds: int = 10, seed: int = 0,
                   beta: float = 0.0, q: float = 0.8,
                   material_path=None, test_profile: Optional[str] = None) -> Dict:
    """跑一次模擬，返回不含時間戳的完整 trace dict（可回放）。"""
    check_parameters(N, rounds, seed, beta, q)
    parsed = parse_venue_vectors(material_path)
    by_clue_id = parsed["by_clue_id"]
    initial = build_initial_state(N, by_clue_id, test_profile=test_profile)
    role_ids = initial["role_ids"]
    K: Dict[str, Set[str]] = {r: set(c) for r, c in initial["K"].items()}
    B: Dict[str, Set[str]] = {r: set(c) for r, c in initial["B"].items()}

    states_by_round: List[Dict] = []
    aggregates_by_round: List[Dict] = []
    rounds_trace: List[Dict] = []

    def snapshot(t: int, messages: List[Dict], counts: Optional[Dict]) -> Tuple[Dict, Dict]:
        persons = {role: _person_state(role, K, B, by_clue_id,
                                       counts=counts if counts else None) for role in role_ids}
        k_values = [persons[role]["k"] for role in role_ids]
        votes = [persons[role]["vote"] for role in role_ids]
        state_changed = 0
        if t > 0 and counts:
            state_changed = sum(
                1 for role in role_ids
                if counts[role]["received"] > 0 and (counts[role]["new_distinct"] > 0 or counts[role]["adopted_new"] > 0)
            )
        aggregates = {
            "t": t,
            "mean_k": sum(k_values) / float(len(k_values)),
            "gini_k": gini(k_values),
            "std_k": statistics.pstdev(k_values) if len(k_values) > 1 else 0.0,
            "population": N,
            "llm_participants": 0,
            "senders_active": len({m["sender"] for m in messages}) if messages else 0,
            "receivers_active": len({m["receiver"] for m in messages}) if messages else 0,
            "state_changed_roles": state_changed,
            "voting_roles": len(votes),
        }
        return persons, aggregates

    # t=0
    persons0, aggregates0 = snapshot(0, [], None)
    states_by_round.append(persons0)
    aggregates_by_round.append(aggregates0)

    for t in range(1, rounds + 1):
        k_map = {role: len(K[role]) for role in role_ids}
        messages: List[Dict] = []
        for sender in role_ids:  # 固定排序
            receiver, p_selected = select_receiver(seed, t, sender, role_ids, k_map, beta)
            clue_id = select_clue(seed, t, sender, K)
            messages.append({
                "t": t,
                "sender": sender,
                "receiver": receiver,
                "clue_id": clue_id,
                "k_sender": k_map[sender],
                "k_receiver": k_map[receiver],
                "p_selected": p_selected,
            })
        updated = update_after_delivery(K, B, messages, q, seed)
        K = updated["K"]
        B = updated["B"]
        counts = updated["counts"]
        persons, aggregates = snapshot(t, messages, counts)
        states_by_round.append(persons)
        aggregates_by_round.append(aggregates)
        rounds_trace.append({"t": t, "messages": updated["processed"], "aggregates": aggregates,
                             "states": persons})

    final_votes = [states_by_round[-1][role]["vote"] for role in role_ids]
    final_choice, final_counts = plurality_choice(final_votes)
    full_scores = compute_scores(set(by_clue_id), by_clue_id)
    optimum_score = max(full_scores.values())

    return {
        "schema": TRACE_SCHEMA,
        "model_version": MODEL_VERSION,
        "technical_probe": True,
        "parameters": {
            "N": N, "rounds": rounds, "seed": seed, "beta": beta, "q": q,
            "test_profile": test_profile,
        },
        "materials": {"path": parsed["material_path"], "sha256": parsed["material_sha256"]},
        "clues": parsed["clues"],
        "role_ids": role_ids,
        "t0": {"states": persons0, "aggregates": aggregates0},
        "rounds": rounds_trace,
        "final": {
            "choice": final_choice,
            "plurality": final_counts,
            "loss": optimum_score - full_scores[final_choice],
            "full_information_scores": full_scores,
        },
    }


if __name__ == "__main__":
    import json
    import sys

    # 最小 CLI：僅供技術探針，不屬於正式實驗入口。
    if len(sys.argv) != 2:
        print("usage: python src/information_feedback.py {0|1}  (beta)", file=sys.stderr)
        sys.exit(2)
    beta_arg = float(sys.argv[1])
    result = run_simulation(N=12, rounds=10, seed=0, beta=beta_arg, q=0.8)
    sys.stdout.write(json.dumps(result, ensure_ascii=False, sort_keys=True))
    sys.stdout.write("\n")
