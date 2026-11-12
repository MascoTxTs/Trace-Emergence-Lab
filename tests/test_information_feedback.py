"""information_feedback 的最小規則核心測試（標準庫 unittest）。

以語義不變量為主：機率正規化、β=0 均等、自我排除、首輪兩組相同、每輪 N 則、
無全局洩漏／同輪轉發、K/B 去重單調且 B⊆K、q=0/q=1 特例、重傳不重試（手算訊息
清單）、固定輸入完整重跑相等、從狀態獨立重算分數／選擇、非法參數報錯，以及
少量測試模式（不交流、全資訊對照）。

運行方式（項目根目錄）：python -m unittest discover -s tests -t . -v
"""

import json
import math
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src import information_feedback as fb  # noqa: E402

MATERIAL = ROOT / "data" / "drafts" / "venue-hidden-profile-v0.1.md"
EXPECTED_SOURCE_IDS = (
    ["C%d-L1" % i for i in (1, 2, 3)] + ["P%d-L1" % i for i in (1, 2, 3, 4, 5, 6)]
)


def small_k_map(values):
    roles = ["role-%02d" % i for i in range(len(values))]
    return {role: value for role, value in zip(roles, values)}


class ParseTests(unittest.TestCase):
    def test_parse_vectors_nine_complete(self):
        parsed = fb.parse_venue_vectors(MATERIAL)
        self.assertEqual([c["source_id"] for c in parsed["clues"]], EXPECTED_SOURCE_IDS)
        by = parsed["by_clue_id"]
        self.assertEqual(len(by), 9)
        self.assertEqual(by["clue-01"]["vector"], {"A": 4, "B": 1, "C": 2})   # C1
        self.assertEqual(by["clue-02"]["vector"], {"A": 3, "B": 1, "C": 1})   # C2
        self.assertEqual(by["clue-04"]["vector"], {"A": 0, "B": 2, "C": 0})   # P1
        self.assertEqual(by["clue-09"]["vector"], {"A": 0, "B": 2, "C": 0})   # P6
        self.assertEqual(parsed["material_sha256"], fb.sha256_file(MATERIAL))

    def test_full_vector_sum(self):
        """完整九卡：A=10、B=15、C=4；三共用卡：A=10、B=3、C=4。"""
        parsed = fb.parse_venue_vectors(MATERIAL)
        full = {"A": 0, "B": 0, "C": 0}
        shared = {"A": 0, "B": 0, "C": 0}
        for clue in parsed["clues"]:
            for option in ("A", "B", "C"):
                full[option] += clue["vector"][option]
                if clue["source_id"].startswith("C"):
                    shared[option] += clue["vector"][option]
        self.assertEqual(full, {"A": 10, "B": 15, "C": 4})
        self.assertEqual(shared, {"A": 10, "B": 3, "C": 4})


class ParameterTests(unittest.TestCase):
    def test_valid_parameters_accepted(self):
        fb.check_parameters(12, 10, 0, 0, 0.8)
        fb.check_parameters(12, 10, 0, 1, 1.0)
        fb.check_parameters(12, 0, 7, 2.0, 0.0)  # 不交流對照允許 0 輪

    def test_invalid_parameters_raise(self):
        cases = [
            dict(N=7), dict(N=5), dict(N=6.0), dict(N=True), dict(N=math.nan),
            dict(rounds=-1), dict(rounds=True), dict(rounds=1.5),
            dict(seed=-1), dict(seed=1.5), dict(seed=True),
            dict(beta=-0.1), dict(beta=math.nan), dict(beta=math.inf), dict(beta=True),
            dict(q=1.5), dict(q=-0.1), dict(q=math.nan), dict(q=math.inf), dict(q=True),
        ]
        base = dict(N=12, rounds=10, seed=0, beta=0.0, q=0.8)
        for override in cases:
            params = dict(base)
            params.update(override)
            with self.assertRaises(fb.SimulationError, msg=str(params)):
                fb.check_parameters(**params)


class MechanismTests(unittest.TestCase):
    def setUp(self):
        self.parsed = fb.parse_venue_vectors(MATERIAL)
        self.by_clue = self.parsed["by_clue_id"]
        self.role_ids = ["role-%02d" % i for i in range(12)]

    def test_beta0_uniform_probabilities(self):
        k_map = small_k_map([4] * 12)
        for sender in self.role_ids:
            others = [r for r in self.role_ids if r != sender]
            for t in range(5):
                receiver, p = fb.select_receiver(0, t, sender, self.role_ids, k_map, 0.0)
                self.assertNotEqual(receiver, sender)
                self.assertAlmostEqual(p, 1.0 / 11.0, places=12)

    def test_probability_normalization_and_self_exclusion(self):
        k_map = small_k_map([4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9])
        for sender in self.role_ids:
            others = [r for r in self.role_ids if r != sender]
            for beta in (0.0, 1.0, 2.0):
                weights = [1.0 + beta * k_map[r] for r in others]
                total = sum(weights)
                self.assertTrue(all(math.isfinite(w) and w >= 0 for w in weights))
                self.assertAlmostEqual(sum(w / total for w in weights), 1.0, places=12)
                for t in range(8):
                    receiver, p = fb.select_receiver(0, t, sender, self.role_ids, k_map, beta)
                    self.assertNotEqual(receiver, sender)
                    self.assertTrue(0.0 < p <= 1.0)

    def test_equal_initial_k_first_round_same_in_both_beta(self):
        run0 = fb.run_simulation(N=12, rounds=1, seed=0, beta=0.0, q=0.8)
        run1 = fb.run_simulation(N=12, rounds=1, seed=0, beta=1.0, q=0.8)
        key = lambda m: (m["sender"], m["receiver"], m["clue_id"])  # noqa: E731
        self.assertEqual([key(m) for m in run0["rounds"][0]["messages"]],
                         [key(m) for m in run1["rounds"][0]["messages"]])

    def test_twelve_messages_each_round(self):
        run = fb.run_simulation(N=12, rounds=10, seed=0, beta=1.0, q=0.8)
        self.assertEqual(len(run["rounds"]), 10)
        for round_trace in run["rounds"]:
            self.assertEqual(len(round_trace["messages"]), 12)

    def test_sent_clue_in_sender_round_start_K_no_forwarding(self):
        run = fb.run_simulation(N=12, rounds=10, seed=0, beta=1.0, q=0.8)
        prev_states = run["t0"]["states"]
        for round_trace in run["rounds"]:
            for message in round_trace["messages"]:
                sender_k = set(prev_states[message["sender"]]["K"])
                self.assertIn(message["clue_id"], sender_k,
                              "clue not in sender round-start K (no global leak / no same-round forwarding)")
            prev_states = round_trace["states"]

    def test_K_B_dedup_monotone_B_subset_K(self):
        run = fb.run_simulation(N=12, rounds=10, seed=0, beta=1.0, q=0.8)
        prev = run["t0"]["states"]
        for round_trace in run["rounds"]:
            for role in self.role_ids:
                state = round_trace["states"][role]
                self.assertEqual(len(state["K"]), len(set(state["K"])), "K must be deduplicated")
                self.assertEqual(len(state["B"]), len(set(state["B"])), "B must be deduplicated")
                self.assertTrue(set(state["B"]).issubset(set(state["K"])), "B must be subset of K")
                self.assertGreaterEqual(len(state["K"]), len(prev[role]["K"]), "K must be monotone")
                self.assertGreaterEqual(len(state["B"]), len(prev[role]["B"]), "B must be monotone")
            prev = round_trace["states"]

    def test_q0_keeps_initial_B_votes_A_but_K_can_grow(self):
        run = fb.run_simulation(N=12, rounds=10, seed=0, beta=1.0, q=0.0)
        initial_b = {role: set(run["t0"]["states"][role]["B"]) for role in self.role_ids}
        self.assertEqual(len(initial_b["role-00"]), 4)
        for round_trace in run["rounds"]:
            for role in self.role_ids:
                state = round_trace["states"][role]
                self.assertEqual(set(state["B"]), initial_b[role], "q=0 must not adopt any new card")
                self.assertEqual(state["vote"], "A", "initial four cards score A highest")
                self.assertGreaterEqual(state["k"], 4)
        final_k = run["rounds"][-1]["states"]
        self.assertTrue(any(final_k[role]["k"] > 4 for role in self.role_ids),
                        "K may still grow under q=0")
        self.assertEqual(run["final"]["choice"], "A")
        self.assertEqual(run["final"]["loss"], 5)

    def test_q1_adopts_all_new_cards(self):
        run = fb.run_simulation(N=12, rounds=10, seed=0, beta=1.0, q=1.0)
        for round_trace in run["rounds"]:
            for role in self.role_ids:
                state = round_trace["states"][role]
                self.assertEqual(set(state["B"]), set(state["K"]), "q=1 must adopt every new card")
                self.assertEqual(state["b"], state["k"])

    def test_retransmit_no_retry_handmade(self):
        K = {"r1": {"x", "y"}, "r2": set()}
        B = {"r1": {"x", "y"}, "r2": set()}
        deliveries = [
            {"t": 1, "sender": "s1", "receiver": "r2", "clue_id": "x"},  # 首次新卡
            {"t": 1, "sender": "s2", "receiver": "r2", "clue_id": "x"},  # 同輪重複
            {"t": 1, "sender": "s3", "receiver": "r1", "clue_id": "x"},  # 舊卡重傳
        ]
        updated = fb.update_after_delivery(K, B, deliveries, q=1.0, seed=0)
        p0, p1, p2 = updated["processed"]
        self.assertTrue(p0["is_first_delivery_this_round"])
        self.assertTrue(p0["adopt_judged"])
        self.assertIs(p0["adopt_outcome"], True)  # q=1 一定採納
        self.assertFalse(p1["is_first_delivery_this_round"])
        self.assertFalse(p1["adopt_judged"])
        self.assertIsNone(p1["adopt_outcome"])
        self.assertFalse(p2["was_new_at_round_start"])
        self.assertFalse(p2["adopt_judged"])
        self.assertIsNone(p2["adopt_outcome"])
        self.assertEqual(updated["K"]["r2"], {"x"}, "same new card counted once")
        self.assertEqual(updated["B"]["r2"], {"x"})
        counts = updated["counts"]
        self.assertEqual(counts["r2"]["received"], 2)
        self.assertEqual(counts["r2"]["new_distinct"], 1)
        self.assertEqual(counts["r2"]["duplicates"], 1)
        self.assertEqual(counts["r1"]["duplicates"], 1)
        self.assertEqual(counts["r1"]["new_distinct"], 0)

        # q=0 時同一次判斷必然不採納（鍵含 receiver/clue_id，不因重複而重抽）
        updated_q0 = fb.update_after_delivery(K, B, deliveries, q=0.0, seed=0)
        self.assertIs(updated_q0["processed"][0]["adopt_outcome"], False)
        self.assertEqual(updated_q0["B"]["r2"], set())

    def test_replay_equality(self):
        a = fb.run_simulation(N=12, rounds=10, seed=0, beta=0.0, q=0.8)
        b = fb.run_simulation(N=12, rounds=10, seed=0, beta=0.0, q=0.8)
        self.assertEqual(a, b)
        self.assertEqual(json.dumps(a, ensure_ascii=False, sort_keys=True),
                         json.dumps(b, ensure_ascii=False, sort_keys=True))

    def test_recompute_scores_and_choice_from_state(self):
        run = fb.run_simulation(N=12, rounds=10, seed=0, beta=1.0, q=0.8)
        for round_trace in run["rounds"]:
            for role in self.role_ids:
                state = round_trace["states"][role]
                scores = fb.compute_scores(set(state["B"]), self.by_clue)
                self.assertEqual(scores, state["scores"])
                self.assertEqual(fb.choose_option(scores), state["vote"])
        final_votes = [run["rounds"][-1]["states"][r]["vote"] for r in self.role_ids]
        choice, counts = fb.plurality_choice(final_votes)
        self.assertEqual(choice, run["final"]["choice"])
        self.assertEqual(counts, run["final"]["plurality"])

    def test_aggregates(self):
        run = fb.run_simulation(N=12, rounds=10, seed=0, beta=1.0, q=0.8)
        t0 = run["t0"]["aggregates"]
        self.assertEqual(t0["population"], 12)
        self.assertEqual(t0["llm_participants"], 0)
        self.assertEqual(t0["mean_k"], 4.0)
        self.assertEqual(t0["gini_k"], 0.0)
        self.assertEqual(t0["senders_active"], 0)
        self.assertEqual(t0["receivers_active"], 0)
        self.assertEqual(t0["voting_roles"], 12)
        for round_trace in run["rounds"]:
            agg = round_trace["aggregates"]
            self.assertEqual(agg["senders_active"], 12)
            self.assertGreaterEqual(agg["receivers_active"], 1)
            self.assertLessEqual(agg["receivers_active"], 12)
            self.assertEqual(agg["voting_roles"], 12)
            self.assertTrue(math.isfinite(agg["mean_k"]))

    def test_messages_p_in_01_and_k_fields(self):
        run = fb.run_simulation(N=12, rounds=10, seed=0, beta=1.0, q=0.8)
        for round_trace in run["rounds"]:
            for message in round_trace["messages"]:
                self.assertTrue(0.0 < message["p_selected"] < 1.0)
                self.assertTrue(math.isfinite(message["p_selected"]))
                self.assertEqual(message["k_sender"], 0 if False else message["k_sender"])  # int 型別
                self.assertIsInstance(message["k_sender"], int)
                self.assertIsInstance(message["k_receiver"], int)

    def test_gini_known_values(self):
        self.assertEqual(fb.gini([0, 0, 0]), 0.0)
        self.assertEqual(fb.gini([4, 4, 4, 4]), 0.0)
        self.assertAlmostEqual(fb.gini([0, 0, 4]), 2.0 / 3.0, places=12)

    def test_no_communication_rounds_zero(self):
        run = fb.run_simulation(N=12, rounds=0, seed=0, beta=1.0, q=0.8)
        self.assertEqual(run["rounds"], [])
        self.assertEqual(run["final"]["choice"], "A")
        self.assertEqual(run["final"]["loss"], 5)

    def test_full_information_control(self):
        run = fb.run_simulation(N=12, rounds=0, seed=0, beta=1.0, q=0.8,
                                test_profile="full-information")
        t0 = run["t0"]["states"]["role-00"]
        self.assertEqual(len(t0["K"]), 9)
        self.assertEqual(len(t0["B"]), 9)
        self.assertEqual(t0["vote"], "B")
        self.assertEqual(run["final"]["choice"], "B")
        self.assertEqual(run["final"]["loss"], 0)

    def test_roles_only_see_opaque_clue_ids(self):
        run = fb.run_simulation(N=12, rounds=10, seed=0, beta=1.0, q=0.8)
        opaque = {"clue-%02d" % i for i in range(1, 10)}
        for round_trace in run["rounds"]:
            for role in self.role_ids:
                state = round_trace["states"][role]
                self.assertTrue(set(state["K"]).issubset(opaque))
                self.assertTrue(set(state["B"]).issubset(opaque))
        for message in run["rounds"][0]["messages"]:
            self.assertIn(message["clue_id"], opaque)

    def test_material_hash_preserved_in_result(self):
        run = fb.run_simulation(N=12, rounds=1, seed=0, beta=0.0, q=0.8)
        self.assertEqual(run["materials"]["sha256"], fb.sha256_file(MATERIAL))


if __name__ == "__main__":
    unittest.main()
