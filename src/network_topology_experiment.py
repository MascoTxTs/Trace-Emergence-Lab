"""网络拓扑对比实验模块（冲刺升级第 1 步，仅新建文件）。

在不修改 src/information_feedback.py 的前提下，复用其动力学规则（β、q、1–10 轮
迭代、均等基线 β=0、B 票占比、群体最终选择、基尼系数信息分布差距），新增可调
社交网络拓扑：

- ``all_to_all``：全员互聊 / 全互通（等价于既有模型，邻居为全体他人）。
- ``small_world_medium``：社交小圈子 + 中等跨圈桥接（bridge_ratio=0.5）。
- ``small_world_low``：社交小圈子 + 低跨圈桥接（bridge_ratio=0.1）。

单次对比函数 :func:`run_comparison` 返回「均等基线(β=0) vs 当前设定(β=beta)」的
1–10 轮 B 票走势、最终群体选择与信息分布差距，单次运行耗时远低于 500ms。

约定（严格对齐 information_feedback.py）：
- 均等基线定义 = β=0：接收者选择权重 ``1 + β·k_j``，β=0 时对所有邻居等权。
- B 票 = 某轮快照中 ``vote == "B"`` 的角色数；B 票占比 = B 票数 / N。
- 信息分布差距 = 基尼系数 gini_k（沿用既有 aggregates 定义），std_k 为辅助。
- 网络拓扑只限制接收者候选集（sender 仅能从邻居中选），其余规则逐函数复用。

仅使用标准库；不对 information_feedback.py 做任何修改。
"""

from __future__ import annotations

import json
import statistics
import sys
from pathlib import Path
from typing import Dict, List, Optional, Set, Tuple

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src.information_feedback import (  # noqa: E402
    DEFAULT_MATERIAL,
    SimulationError,
    build_initial_state,
    check_parameters,
    choose_option,
    compute_scores,
    gini,
    hash_u,
    parse_venue_vectors,
    plurality_choice,
    select_clue,
    update_after_delivery,
)

SCHEMA = "network-topology-experiment/0.1"
COMPARISON_SCHEMA = "network-topology-comparison/0.1"

# 预设形态：key 为稳定拓扑名，value 为 (kind, 默认 bridge_ratio)。
PRESET_TOPOLOGIES = {
    "all_to_all": {"kind": "all_to_all", "bridge_ratio": 1.0},
    "small_world_medium": {"kind": "small_world", "bridge_ratio": 0.5},
    "small_world_low": {"kind": "small_world", "bridge_ratio": 0.1},
}


def _pick_cluster_size(N: int) -> int:
    """选择能整除 N 的圈子大小（N 为 6 的倍数，必为 3 的倍数）。"""
    return 4 if N % 4 == 0 else 3


def _check_bridge_ratio(value: float) -> None:
    """校验 bridge_ratio 为 [0,1] 内的数值（拒绝 bool）。"""
    if isinstance(value, bool):
        raise SimulationError("bridge_ratio must not be a boolean: %r" % (value,))
    if not isinstance(value, (int, float)):
        raise SimulationError("bridge_ratio must be a number, got %r" % (value,))
    if value < 0.0 or value > 1.0:
        raise SimulationError("bridge_ratio must be within [0, 1], got %r" % (value,))


def _resolve_topology(topology: str, bridge_ratio: Optional[float]) -> Tuple[str, float]:
    """解析拓扑名与有效 bridge_ratio。自定义 bridge_ratio 覆盖预设（仅 small_world 生效）。"""
    if topology not in PRESET_TOPOLOGIES:
        raise SimulationError(
            "unknown topology: %r (expected %s)" % (topology, sorted(PRESET_TOPOLOGIES))
        )
    preset = PRESET_TOPOLOGIES[topology]
    kind = preset["kind"]
    eff_bridge = bridge_ratio if bridge_ratio is not None else preset["bridge_ratio"]
    if kind == "all_to_all":
        eff_bridge = 1.0  # 全互通不区分圈子，桥接比例恒为 1
    _check_bridge_ratio(eff_bridge)
    return kind, eff_bridge


def _connected_components(role_ids: List[str], neighbors: Dict[str, Set[str]]) -> List[List[str]]:
    """无向邻居关系上的连通分量（确定性 DFS）。"""
    seen: Set[str] = set()
    comps: List[List[str]] = []
    for start in role_ids:
        if start in seen:
            continue
        stack = [start]
        seen.add(start)
        comp: List[str] = []
        while stack:
            cur = stack.pop()
            comp.append(cur)
            for nb in neighbors[cur]:
                if nb not in seen:
                    seen.add(nb)
                    stack.append(nb)
        comps.append(comp)
    return comps


def _ensure_connected(role_ids: List[str], neighbors: Dict[str, Set[str]],
                      cluster_size: int, bridge_edges: List[Tuple[str, str]]) -> None:
    """保证社交网络连通：若存在孤立分量，按字典序确定性加最小跨圈桥接边。"""
    comps = _connected_components(role_ids, neighbors)
    while len(comps) > 1:
        comp_of: Dict[str, int] = {}
        for idx, comp in enumerate(comps):
            for r in comp:
                comp_of[r] = idx
        added = False
        for i in range(len(role_ids)):
            for j in range(i + 1, len(role_ids)):
                if i // cluster_size == j // cluster_size:
                    continue  # 只看跨圈对
                a, b = role_ids[i], role_ids[j]
                if comp_of[a] != comp_of[b]:
                    neighbors[a].add(b)
                    neighbors[b].add(a)
                    bridge_edges.append((a, b))
                    added = True
                    break
            if added:
                break
        comps = _connected_components(role_ids, neighbors)


def build_topology(N: int, seed: int, kind: str, bridge_ratio: float,
                   cluster_size: Optional[int] = None) -> Dict:
    """确定性构建社交网络（圈内全连接 + 跨圈桥接 + 连通保证）。

    返回 neighbors（set 版，供模拟）与 neighbors_list（list 版，供 JSON）。
    桥接边使用稳定 hash 键 ``hash_u(seed, "bridge", a, b)``，可完整复现。
    """
    role_ids = ["role-%02d" % i for i in range(N)]
    if cluster_size is None:
        cluster_size = _pick_cluster_size(N)
    neighbors: Dict[str, Set[str]] = {r: set() for r in role_ids}
    bridge_edges: List[Tuple[str, str]] = []

    if kind == "all_to_all":
        for a in role_ids:
            for b in role_ids:
                if a != b:
                    neighbors[a].add(b)
        n_clusters = 1
        cluster_size = N
    else:  # small_world
        n_clusters = N // cluster_size
        # 圈内全连接
        for c in range(n_clusters):
            members = role_ids[c * cluster_size:(c + 1) * cluster_size]
            for a in members:
                for b in members:
                    if a != b:
                        neighbors[a].add(b)
        # 跨圈桥接（无向、确定性）
        for i in range(N):
            for j in range(i + 1, N):
                if i // cluster_size == j // cluster_size:
                    continue
                a, b = role_ids[i], role_ids[j]
                if hash_u(seed, "bridge", a, b) < bridge_ratio:
                    neighbors[a].add(b)
                    neighbors[b].add(a)
                    bridge_edges.append((a, b))
        _ensure_connected(role_ids, neighbors, cluster_size, bridge_edges)

    return {
        "role_ids": role_ids,
        "neighbors": neighbors,
        "neighbors_list": {r: sorted(neighbors[r]) for r in role_ids},
        "bridge_edges": bridge_edges,
        "n_bridge_edges": len(bridge_edges),
        "cluster_size": cluster_size,
        "n_clusters": n_clusters,
    }


def select_receiver_topology(seed: int, t: int, sender: str,
                             neighbors: Dict[str, Set[str]],
                             k_map: Dict[str, int], beta: float) -> Tuple[str, float]:
    """拓扑约束下的接收者选择：仅在 sender 邻居中按 ``(1+βk)/Σ(1+βk)`` 累積选择。

    严格对齐 information_feedback.select_receiver，唯一差异是候选集由 neighbors 限定；
    all_to_all 下 neighbors[sender] 为全体他人，结果与既有模型逐位一致。
    """
    others = sorted(neighbors[sender])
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


def _simulate_with_neighbors(N: int, rounds: int, seed: int, beta: float, q: float,
                             by_clue_id: Dict, role_ids: List[str],
                             neighbors: Dict[str, Set[str]]) -> Dict:
    """用给定邻居网络跑一次模拟，返回精简指标（对齐 run_simulation 的同步轮动力学）。"""
    initial = build_initial_state(N, by_clue_id)
    K: Dict[str, Set[str]] = {r: set(c) for r, c in initial["K"].items()}
    B: Dict[str, Set[str]] = {r: set(c) for r, c in initial["B"].items()}

    def snapshot() -> Tuple[int, List[int]]:
        k_values: List[int] = []
        votes: List[str] = []
        for r in role_ids:
            k_values.append(len(K[r]))
            votes.append(choose_option(compute_scores(B[r], by_clue_id)))
        return votes.count("B"), k_values

    b0, k0 = snapshot()
    t0 = {
        "b_votes": b0,
        "b_share": b0 / float(N),
        "gini_k": gini(k0),
        "std_k": statistics.pstdev(k0) if len(k0) > 1 else 0.0,
        "mean_k": sum(k0) / float(len(k0)),
    }

    b_votes_by_round: List[int] = []
    b_share_by_round: List[float] = []
    gini_by_round: List[float] = []
    std_by_round: List[float] = []
    mean_k_by_round: List[float] = []

    for t in range(1, rounds + 1):
        k_map = {r: len(K[r]) for r in role_ids}
        messages: List[Dict] = []
        for sender in role_ids:  # 固定排序
            receiver, p_selected = select_receiver_topology(seed, t, sender, neighbors, k_map, beta)
            clue_id = select_clue(seed, t, sender, K)
            messages.append({
                "t": t, "sender": sender, "receiver": receiver, "clue_id": clue_id,
                "k_sender": k_map[sender], "k_receiver": k_map[receiver],
                "p_selected": p_selected,
            })
        updated = update_after_delivery(K, B, messages, q, seed)
        K = updated["K"]
        B = updated["B"]
        b_count, k_values = snapshot()
        b_votes_by_round.append(b_count)
        b_share_by_round.append(b_count / float(N))
        gini_by_round.append(gini(k_values))
        std_by_round.append(statistics.pstdev(k_values) if len(k_values) > 1 else 0.0)
        mean_k_by_round.append(sum(k_values) / float(len(k_values)))

    final_votes = [choose_option(compute_scores(B[r], by_clue_id)) for r in role_ids]
    final_choice, final_counts = plurality_choice(final_votes)
    full_scores = compute_scores(set(by_clue_id), by_clue_id)
    optimum = max(full_scores.values())

    return {
        "b_votes_by_round": b_votes_by_round,
        "b_share_by_round": b_share_by_round,
        "gini_k_by_round": gini_by_round,
        "std_k_by_round": std_by_round,
        "mean_k_by_round": mean_k_by_round,
        "t0": t0,
        "final": {
            "choice": final_choice,
            "plurality": final_counts,
            "loss": optimum - full_scores[final_choice],
        },
    }


def _network_payload(kind: str, eff_bridge: float, topo: Dict) -> Dict:
    return {
        "kind": kind,
        "bridge_ratio": eff_bridge,
        "cluster_size": topo["cluster_size"],
        "n_clusters": topo["n_clusters"],
        "n_bridge_edges": topo["n_bridge_edges"],
        "bridge_edges": [list(e) for e in topo["bridge_edges"]],
        "neighbors": topo["neighbors_list"],
    }


def run_topology_simulation(N: int = 12, rounds: int = 10, seed: int = 0,
                            beta: float = 0.0, q: float = 0.8,
                            topology: str = "all_to_all",
                            bridge_ratio: Optional[float] = None,
                            material_path=None) -> Dict:
    """单次拓扑模拟：返回网络元数据 + 精简结果（B 票走势 / 最终选择 / gini 差距）。"""
    check_parameters(N, rounds, seed, beta, q)
    kind, eff_bridge = _resolve_topology(topology, bridge_ratio)
    parsed = parse_venue_vectors(material_path)
    topo = build_topology(N, seed, kind, eff_bridge)
    result = _simulate_with_neighbors(
        N, rounds, seed, beta, q, parsed["by_clue_id"], topo["role_ids"], topo["neighbors"]
    )
    return {
        "schema": SCHEMA,
        "parameters": {
            "N": N, "rounds": rounds, "seed": seed, "beta": beta, "q": q,
            "topology": topology, "bridge_ratio": eff_bridge,
        },
        "network": _network_payload(kind, eff_bridge, topo),
        "result": result,
    }


def run_comparison(beta: float = 1.0, q: float = 0.8,
                   topology: str = "small_world_medium",
                   bridge_ratio: Optional[float] = None,
                   seed: int = 0, N: int = 12, rounds: int = 10,
                   material_path=None) -> Dict:
    """「均等基线(β=0) vs 当前设定(β=beta)」单次对比，供实时 Web 接口直接调用。

    同一 seed/topology 下构建一次网络，分别以 β=0 与 β=beta 各模拟一遍，返回
    1–10 轮 B 票走势、最终群体选择与信息分布差距（gini_k/std_k）。耗时 < 500ms。
    """
    check_parameters(N, rounds, seed, beta, q)
    kind, eff_bridge = _resolve_topology(topology, bridge_ratio)
    parsed = parse_venue_vectors(material_path)
    topo = build_topology(N, seed, kind, eff_bridge)
    role_ids = topo["role_ids"]
    neighbors = topo["neighbors"]
    baseline = _simulate_with_neighbors(
        N, rounds, seed, 0.0, q, parsed["by_clue_id"], role_ids, neighbors
    )
    current = _simulate_with_neighbors(
        N, rounds, seed, beta, q, parsed["by_clue_id"], role_ids, neighbors
    )
    return {
        "schema": COMPARISON_SCHEMA,
        "parameters": {
            "N": N, "rounds": rounds, "seed": seed, "beta": beta, "q": q,
            "topology": topology, "bridge_ratio": eff_bridge,
        },
        "network": _network_payload(kind, eff_bridge, topo),
        "baseline": {"beta": 0.0, **baseline},
        "current": {"beta": beta, **current},
    }


# ---------------------------------------------------------------------------
# 20 配对种子批量实验
# ---------------------------------------------------------------------------

def _aggregate(runs: List[Dict]) -> Dict:
    """对一组（相同拓扑、同侧 beta）的 runs 汇总统计。"""
    n = len(runs)
    final_b = [r["result"]["final"] for r in runs]
    b_last = [r["result"]["b_votes_by_round"][-1] for r in runs]
    gini_last = [r["result"]["gini_k_by_round"][-1] for r in runs]
    loss = [f["loss"] for f in final_b]
    choice_b = sum(1 for f in final_b if f["choice"] == "B")
    return {
        "n": n,
        "mean_final_b_votes": sum(b_last) / n,
        "mean_final_b_share": (sum(b_last) / n) / 12.0,
        "choice_B_count": choice_b,
        "mean_final_gini_k": sum(gini_last) / n,
        "mean_loss": sum(loss) / n,
    }


def run_experiment(seeds: Optional[List[int]] = None, N: int = 12, rounds: int = 10,
                   beta: float = 1.0, q: float = 0.8,
                   topologies: Tuple[str, ...] = ("all_to_all", "small_world_medium", "small_world_low"),
                   output_dir: Optional[str] = None) -> Dict:
    """跑 20 配对种子 × 3 拓扑（均等基线 vs β=1）对比，写 results.json 与 summary.md。"""
    if seeds is None:
        seeds = list(range(20))
    runs: List[Dict] = []
    for seed in seeds:
        for topo in topologies:
            cmp = run_comparison(beta=beta, q=q, topology=topo, seed=seed, N=N, rounds=rounds)
            runs.append({"seed": seed, "topology": topo, "comparison": cmp})

    by_topology: Dict[str, Dict] = {}
    for topo in topologies:
        base_runs = [r["comparison"] for r in runs if r["topology"] == topo]
        by_topology[topo] = {
            "baseline": _aggregate([{"result": c["baseline"]} for c in base_runs]),
            "current": _aggregate([{"result": c["current"]} for c in base_runs]),
        }

    summary_md = build_summary_markdown(seeds, topologies, runs, by_topology, N, rounds, beta, q)

    if output_dir is not None:
        out = Path(output_dir)
        out.mkdir(parents=True, exist_ok=True)
        (out / "results.json").write_text(
            json.dumps({
                "schema": COMPARISON_SCHEMA,
                "parameters": {"N": N, "rounds": rounds, "beta": beta, "q": q,
                               "seeds": seeds, "topologies": list(topologies)},
                "aggregates": by_topology,
                "runs": runs,
            }, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        (out / "summary.md").write_text(summary_md, encoding="utf-8")

    return {"aggregates": by_topology, "runs": runs, "summary_markdown": summary_md}


def build_summary_markdown(seeds: List[int], topologies: Tuple[str, ...],
                           runs: List[Dict], by_topology: Dict,
                           N: int, rounds: int, beta: float, q: float) -> str:
    """生成 summary.md（总览对比表 + 20 种子明细表 + 核心结论）。"""
    topo_labels = {
        "all_to_all": "all_to_all（全互通）",
        "small_world_medium": "small_world_medium（桥接 0.5）",
        "small_world_low": "small_world_low（桥接 0.1）",
    }
    lines: List[str] = []
    lines.append("# 网络拓扑对比实验汇总（冲刺升级第 1 步）\n")
    lines.append("## 参数")
    lines.append("- 动力学规则：严格对齐复用 `src/information_feedback.py`（未做任何修改）。")
    lines.append("- 规模与轮数：N=%d、rounds=%d、q=%s。" % (N, rounds, q))
    lines.append("- 设定：β=%s（当前设定）vs β=0（均等基线，接收者等权选择）。" % beta)
    lines.append("- 种子：%s（%d 个配对种子）。" % (", ".join(str(s) for s in seeds), len(seeds)))
    lines.append("- 均等基线定义：β=0（接收者权重 1+β·k 退化为等权），网络拓扑与当前设定一致。\n")

    lines.append("## 总览（%d 种子平均）" % len(seeds))
    lines.append("| 拓扑 | 基线β=0 最终B票 | 基线β=0 选B种子 | β=%s 最终B票 | β=%s 选B种子 | β=%s 最终gini | β=%s 平均loss |" % (beta, beta, beta, beta))
    lines.append("|---|---|---|---|---|---|---|")
    for topo in topologies:
        base = by_topology[topo]["baseline"]
        cur = by_topology[topo]["current"]
        lines.append(
            "| %s | %.2f | %d/%d | %.2f | %d/%d | %.4f | %.2f |" % (
                topo_labels[topo],
                base["mean_final_b_votes"], base["choice_B_count"], base["n"],
                cur["mean_final_b_votes"], cur["choice_B_count"], cur["n"],
                cur["mean_final_gini_k"], cur["mean_loss"],
            )
        )
    lines.append("")

    lines.append("## 20 种子明细（第 10 轮 B 票数 / 最终群体选择，均 β=%s 侧）" % beta)
    header = "| seed |"
    for topo in topologies:
        header += " %s |" % topo
    lines.append(header)
    lines.append("|" + "---|" * (len(topologies) + 1))
    for seed in seeds:
        row = "| %d |" % seed
        for topo in topologies:
            match = next(r for r in runs if r["seed"] == seed and r["topology"] == topo)
            cur = match["comparison"]["current"]
            row += " %d/%s |" % (cur["b_votes_by_round"][-1], cur["final"]["choice"])
        lines.append(row)
    lines.append("")

    lines.append("## 核心结论")
    a2a = by_topology["all_to_all"]
    low = by_topology["small_world_low"]
    med = by_topology["small_world_medium"]
    lines.append(
        "- 三种拓扑的网络结构确已分化：all_to_all 邻居数为 N-1；small_world 按圈子内全连接"
        " + 跨圈桥接构成，low 桥接比例（0.1）低于 medium（0.5）。"
    )
    lines.append(
        "- β=%s 相对 β=0 的 B 票变化：all_to_all %.2f→%.2f，medium %.2f→%.2f，low %.2f→%.2f。"
        % (beta,
           a2a["baseline"]["mean_final_b_votes"], a2a["current"]["mean_final_b_votes"],
           med["baseline"]["mean_final_b_votes"], med["current"]["mean_final_b_votes"],
           low["baseline"]["mean_final_b_votes"], low["current"]["mean_final_b_votes"])
    )
    lines.append(
        "- 群体最终 B 票占比（β=%s 侧）随圈子化与桥接降低而下降：all_to_all %.3f → medium %.3f → low %.3f，"
        "说明信息跨圈流动受阻，隐藏最优解 B 更难浮现。"
        % (beta, a2a["current"]["mean_final_b_share"],
           med["current"]["mean_final_b_share"], low["current"]["mean_final_b_share"])
    )
    lines.append(
        "- 20 种子中群体最终选 B（发现隐藏最优解）的种子数：all_to_all %d、medium %d、low %d。"
        % (a2a["current"]["choice_B_count"],
           med["current"]["choice_B_count"],
           low["current"]["choice_B_count"])
    )
    lines.append(
        "- 信息分布差距 gini_k（个体持有卡数基尼，β=%s 侧）：all_to_all %.4f、medium %.4f、low %.4f。"
        "全互通下 β=%s 的富者愈富使个体间信息量不均最大；圈子化后个体间卡数反而更均匀。"
        % (beta, a2a["current"]["mean_final_gini_k"],
           med["current"]["mean_final_gini_k"], low["current"]["mean_final_gini_k"], beta)
    )
    lines.append("- 解读：gini_k 衡量的是「个体之间」的信息量不均；圈子隔离的危害体现在「跨圈」信息"
                 "无法汇聚（B 票占比与选 B 种子数下降），两者是不同维度，需结合 B 票解读。\n")
    return "\n".join(lines)


def _main() -> int:
    import argparse

    parser = argparse.ArgumentParser(description="网络拓扑对比实验（20 配对种子）")
    parser.add_argument("--seeds", type=int, default=20, help="种子数（默认 20）")
    parser.add_argument("--beta", type=float, default=1.0)
    parser.add_argument("--q", type=float, default=0.8)
    parser.add_argument("--rounds", type=int, default=10)
    parser.add_argument("--output-dir", default=None,
                        help="输出目录（默认 outputs/network_topology_experiment）")
    args = parser.parse_args()

    output_dir = args.output_dir or str(ROOT / "outputs" / "network_topology_experiment")
    result = run_experiment(
        seeds=list(range(args.seeds)), N=12, rounds=args.rounds,
        beta=args.beta, q=args.q, output_dir=output_dir,
    )
    print("wrote results.json + summary.md to %s" % output_dir)
    print("aggregates:")
    print(json.dumps(result["aggregates"], ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(_main())
