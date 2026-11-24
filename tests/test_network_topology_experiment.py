"""network_topology_experiment 的测试（标准库 unittest）。

覆盖：固定种子可复现性、三种网络形态/跨圈桥接比例差异生效、返回字段完整性、
单次对比耗时 < 0.5 秒，以及 all_to_all 与既有模型 information_feedback 的严格对齐。

运行方式（项目根目录）：python -m unittest discover -s tests -t . -v
"""

from __future__ import annotations

import json
import sys
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src import information_feedback as fb  # noqa: E402
from src import network_topology_experiment as ntx  # noqa: E402

TOPOLOGIES = ("all_to_all", "small_world_medium", "small_world_low")


class TestTopologyConstruction(unittest.TestCase):
    """网络形态与跨圈桥接比例的差异生效。"""

    def test_all_to_all_neighbors_are_all_others(self):
        topo = ntx.build_topology(12, seed=0, kind="all_to_all", bridge_ratio=1.0)
        self.assertEqual(topo["n_clusters"], 1)
        self.assertEqual(topo["n_bridge_edges"], 0)
        for role in topo["role_ids"]:
            self.assertEqual(len(topo["neighbors"][role]), 11, "all_to_all 邻居应为 N-1")

    def test_small_world_neighbors_are_restricted(self):
        med = ntx.build_topology(12, seed=0, kind="small_world", bridge_ratio=0.5)
        self.assertEqual(med["n_clusters"], 3)
        for role in med["role_ids"]:
            self.assertLess(len(med["neighbors"][role]), 11,
                            "small_world 邻居应少于全互通")
            self.assertGreaterEqual(len(med["neighbors"][role]), 3,
                                    "圈内全连接至少 3 个邻居")

    def test_lower_bridge_ratio_gives_fewer_bridge_edges(self):
        low = ntx.build_topology(12, seed=0, kind="small_world", bridge_ratio=0.05)
        high = ntx.build_topology(12, seed=0, kind="small_world", bridge_ratio=0.9)
        self.assertLess(low["n_bridge_edges"], high["n_bridge_edges"],
                        "低桥接比例应产生更少跨圈桥接边")

    def test_three_presets_have_distinct_bridge_edges(self):
        med = ntx.build_topology(12, seed=0, kind="small_world", bridge_ratio=0.5)
        low = ntx.build_topology(12, seed=0, kind="small_world", bridge_ratio=0.1)
        self.assertLessEqual(low["n_bridge_edges"], med["n_bridge_edges"])
        self.assertGreater(med["n_bridge_edges"], 0)

    def test_topology_is_deterministic_and_connected(self):
        a = ntx.build_topology(12, seed=7, kind="small_world", bridge_ratio=0.2)
        b = ntx.build_topology(12, seed=7, kind="small_world", bridge_ratio=0.2)
        self.assertEqual(a["neighbors_list"], b["neighbors_list"])
        self.assertEqual(a["bridge_edges"], b["bridge_edges"])
        # 每个节点至少有一个邻居（连通性保证）
        for role in a["role_ids"]:
            self.assertGreaterEqual(len(a["neighbors"][role]), 1)


class TestComparisonAPI(unittest.TestCase):
    """单次对比函数的可复现、字段完整与耗时。"""

    def test_fixed_seed_reproducible(self):
        for topo in TOPOLOGIES:
            a = ntx.run_comparison(beta=1.0, q=0.8, topology=topo, seed=3)
            b = ntx.run_comparison(beta=1.0, q=0.8, topology=topo, seed=3)
            self.assertEqual(
                json.dumps(a, sort_keys=True), json.dumps(b, sort_keys=True),
                "%s 固定种子应完全可复现" % topo,
            )

    def test_return_fields_complete(self):
        cmp = ntx.run_comparison(beta=1.0, q=0.8, topology="small_world_medium", seed=0)
        self.assertIn("parameters", cmp)
        self.assertIn("network", cmp)
        for side in ("baseline", "current"):
            s = cmp[side]
            self.assertEqual(len(s["b_votes_by_round"]), 10)
            self.assertEqual(len(s["b_share_by_round"]), 10)
            self.assertEqual(len(s["gini_k_by_round"]), 10)
            self.assertEqual(len(s["std_k_by_round"]), 10)
            for b in s["b_votes_by_round"]:
                self.assertTrue(0 <= b <= 12)
            for share in s["b_share_by_round"]:
                self.assertTrue(0.0 <= share <= 1.0)
            self.assertIn("choice", s["final"])
            self.assertIn("plurality", s["final"])
            self.assertIn("loss", s["final"])
            self.assertIn("gini_k", s["t0"])
        self.assertEqual(cmp["baseline"]["beta"], 0.0)
        self.assertEqual(cmp["current"]["beta"], 1.0)

    def test_single_comparison_under_500ms(self):
        # 预热一次以排除首次材料解析的影响
        ntx.run_comparison(beta=1.0, q=0.8, topology="all_to_all", seed=0)
        for topo in TOPOLOGIES:
            start = time.perf_counter()
            ntx.run_comparison(beta=1.0, q=0.8, topology=topo, seed=1)
            elapsed_ms = (time.perf_counter() - start) * 1000.0
            self.assertLess(elapsed_ms, 500.0,
                            "%s 单次对比耗时 %.2fms 超过 500ms" % (topo, elapsed_ms))

    def test_custom_bridge_ratio_overrides_preset(self):
        a = ntx.run_comparison(beta=1.0, q=0.8, topology="small_world_low",
                               bridge_ratio=0.9, seed=2)
        b = ntx.run_comparison(beta=1.0, q=0.8, topology="small_world_low", seed=2)
        self.assertEqual(a["parameters"]["bridge_ratio"], 0.9)
        self.assertEqual(b["parameters"]["bridge_ratio"], 0.1)
        self.assertGreater(a["network"]["n_bridge_edges"],
                           b["network"]["n_bridge_edges"])


class TestAllToAllAlignment(unittest.TestCase):
    """all_to_all 拓扑必须与既有模型 information_feedback 逐位一致。"""

    def test_all_to_all_matches_existing_model(self):
        for beta in (0.0, 1.0):
            for seed in (0, 1, 5):
                sim = ntx.run_topology_simulation(
                    N=12, rounds=10, seed=seed, beta=beta, q=0.8, topology="all_to_all"
                )
                ref = fb.run_simulation(N=12, rounds=10, seed=seed, beta=beta, q=0.8)
                ref_b = []
                ref_gini = []
                for t in range(10):
                    ref_b.append(sum(
                        1 for r in ref["role_ids"]
                        if ref["rounds"][t]["states"][r]["vote"] == "B"
                    ))
                    ref_gini.append(ref["rounds"][t]["aggregates"]["gini_k"])
                self.assertEqual(sim["result"]["b_votes_by_round"], ref_b)
                self.assertEqual(sim["result"]["final"]["choice"], ref["final"]["choice"])
                self.assertEqual(sim["result"]["final"]["plurality"], ref["final"]["plurality"])
                self.assertEqual(sim["result"]["final"]["loss"], ref["final"]["loss"])
                for a, b in zip(sim["result"]["gini_k_by_round"], ref_gini):
                    self.assertAlmostEqual(a, b, places=12)


if __name__ == "__main__":
    unittest.main()
