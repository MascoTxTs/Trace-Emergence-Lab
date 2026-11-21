"""sim_baseline_export 的測試：手算 fixture、獨立投票重算、同步/無自環/配對、
跨進程位元組一致性，以及 120×30×1 性能驗收。

運行方式（專案根目錄）：python -m unittest discover -s tests -t . -v
本檔不呼叫 LLM、不新增依賴、不改凍結核心；只複用 src/information_feedback 的
build_initial_state / update_after_delivery / compute_scores / choose_option 等公開
函式，並用手寫的獨立投票重算交叉核對匯出結果。
"""

import hashlib
import json
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src import information_feedback as fb  # noqa: E402
from src import sim_baseline_export as sb  # noqa: E402

MATERIAL = ROOT / "data" / "drafts" / "venue-hidden-profile-v0.1.md"
FIXED_GIT_SHA = "0123456789abcdef0123456789abcdef01234567"


def independent_vote(adopted_clue_ids, by_clue):
    """測試側「獨立」重算投票：手工累加 A/B/C 點數，平手 A→B→C。

    刻意不呼叫 fb.compute_scores / fb.choose_option，只重複其規則做交叉核對。
    """
    scores = {"A": 0, "B": 0, "C": 0}
    for cid in adopted_clue_ids:
        vector = by_clue[cid]["vector"]
        scores["A"] += vector["A"]
        scores["B"] += vector["B"]
        scores["C"] += vector["C"]
    best = "A"
    for option in ("B", "C"):
        if scores[option] > scores[best]:
            best = option
    return best, scores


def read_jsonl(path):
    rows = []
    with open(path, "r", encoding="utf-8", newline="\n") as fh:
        for line in fh:
            rows.append(json.loads(line))
    return rows


def sha256_file(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def make_states(role_ids, K, B, by_clue, counts=None):
    """依 K/B 建 _person_state 同構的 states dict（供 replay/快照交叉核對）。"""
    states = {}
    for role in role_ids:
        scores = fb.compute_scores(B[role], by_clue)
        state = {
            "role": role,
            "k": len(K[role]),
            "b": len(B[role]),
            "K": sorted(K[role]),
            "B": sorted(B[role]),
            "scores": scores,
            "vote": fb.choose_option(scores),
            "received": 0,
        }
        if counts and role in counts:
            state["received"] = counts[role]["received"]
        states[role] = state
    return states


class FixtureTests(unittest.TestCase):
    """12 人手算 fixture：明確圖、持卡、固定送達與投票期望。"""

    def setUp(self):
        self.parsed = fb.parse_venue_vectors(MATERIAL)
        self.by_clue = self.parsed["by_clue_id"]
        self.N = 12
        self.initial = fb.build_initial_state(self.N, self.by_clue)
        self.role_ids = self.initial["role_ids"]
        self.K0 = {r: set(self.initial["K"][r]) for r in self.role_ids}
        self.B0 = {r: set(self.initial["B"][r]) for r in self.role_ids}

    def test_initial_holdings_hand_calc(self):
        """每人 3 共用卡 + 1 張 P；P 按每連續 N/6 人分配；初始票皆 A。"""
        shared = {"clue-01", "clue-02", "clue-03"}
        per = self.N // 6
        for i, role in enumerate(self.role_ids):
            expected_p = "clue-%02d" % (4 + i // per)
            self.assertEqual(self.K0[role], shared | {expected_p}, role)
            self.assertEqual(self.B0[role], self.K0[role], role)
            self.assertEqual(self.K0[role], self.B0[role], "初始 K==B")
        for role in self.role_ids:
            self.assertEqual(independent_vote(self.B0[role], self.by_clue)[0], "A")

    def test_fixed_delivery_round_end_hand_calc(self):
        """固定送達：role-10 收 P1/P2/P3（含一次同輪重複）→ m 由 1 變 4、票 A→B。"""
        deliveries = [
            {"t": 1, "sender": "role-00", "receiver": "role-10", "clue_id": "clue-04"},
            {"t": 1, "sender": "role-01", "receiver": "role-10", "clue_id": "clue-04"},  # 同輪重複
            {"t": 1, "sender": "role-02", "receiver": "role-10", "clue_id": "clue-05"},
            {"t": 1, "sender": "role-04", "receiver": "role-10", "clue_id": "clue-06"},
            {"t": 1, "sender": "role-10", "receiver": "role-00", "clue_id": "clue-01"},  # 舊卡重傳
        ]
        updated = fb.update_after_delivery(self.K0, self.B0, deliveries, q=1.0, seed=0)
        K1, B1 = updated["K"], updated["B"]
        # role-10：+04,05,06；04 重複不重複計入
        self.assertEqual(K1["role-10"], {"clue-01", "clue-02", "clue-03", "clue-04",
                                          "clue-05", "clue-06", "clue-09"})
        self.assertEqual(B1["role-10"], K1["role-10"])  # q=1 全採納
        self.assertEqual(updated["counts"]["role-10"]["received"], 4)
        self.assertEqual(updated["counts"]["role-10"]["new_distinct"], 3)
        self.assertEqual(updated["counts"]["role-10"]["duplicates"], 1)
        self.assertEqual(updated["counts"]["role-10"]["adopted_new"], 3)
        # role-00：收舊卡 clue-01，無變化
        self.assertEqual(K1["role-00"], self.K0["role-00"])
        self.assertEqual(B1["role-00"], self.B0["role-00"])
        self.assertEqual(updated["counts"]["role-00"]["received"], 1)
        self.assertEqual(updated["counts"]["role-00"]["duplicates"], 1)
        # m 與票（獨立重算）
        src = {c["clue_id"]: c["source_id"] for c in self.parsed["clues"]}
        m10 = sb._p_count(B1["role-10"], src)
        self.assertEqual(m10, 4)
        self.assertEqual(independent_vote(B1["role-10"], self.by_clue)[0], "B")
        self.assertEqual(independent_vote(B1["role-00"], self.by_clue)[0], "A")

    def test_processed_flags_separate_was_new_and_is_first(self):
        """同輪首次與輪初新鮮分開：重複傳 P1 時 was_new=True 但 is_first=False。"""
        deliveries = [
            {"t": 1, "sender": "role-00", "receiver": "role-10", "clue_id": "clue-04"},
            {"t": 1, "sender": "role-01", "receiver": "role-10", "clue_id": "clue-04"},
            {"t": 1, "sender": "role-10", "receiver": "role-00", "clue_id": "clue-01"},
        ]
        updated = fb.update_after_delivery(self.K0, self.B0, deliveries, q=1.0, seed=0)
        p0, p1, p2 = updated["processed"]
        self.assertTrue(p0["was_new_at_round_start"])
        self.assertTrue(p0["is_first_delivery_this_round"])
        self.assertIs(p0["adopt_outcome"], True)
        self.assertTrue(p1["was_new_at_round_start"])           # 仍屬輪初新鮮
        self.assertFalse(p1["is_first_delivery_this_round"])    # 同輪非首次
        self.assertIsNone(p1["adopt_outcome"])
        self.assertFalse(p2["was_new_at_round_start"])          # 舊卡非新鮮
        self.assertFalse(p2["is_first_delivery_this_round"])

    def test_replay_votes_hand_calc(self):
        """逐條採納回放的局部票與手算一致；回放後 B 等於輪末 B。"""
        deliveries = [
            {"t": 1, "sender": "role-00", "receiver": "role-10", "clue_id": "clue-04"},
            {"t": 1, "sender": "role-01", "receiver": "role-10", "clue_id": "clue-04"},
            {"t": 1, "sender": "role-02", "receiver": "role-10", "clue_id": "clue-05"},
            {"t": 1, "sender": "role-04", "receiver": "role-10", "clue_id": "clue-06"},
            {"t": 1, "sender": "role-10", "receiver": "role-00", "clue_id": "clue-01"},
        ]
        updated = fb.update_after_delivery(self.K0, self.B0, deliveries, q=1.0, seed=0)
        prev_states = make_states(self.role_ids, self.K0, self.B0, self.by_clue)
        round_end_states = make_states(self.role_ids, updated["K"], updated["B"],
                                       self.by_clue, counts=updated["counts"])
        round_trace = {"messages": updated["processed"], "states": round_end_states}
        pairs, replayed_B = sb.replay_round_votes(round_trace, prev_states,
                                                  self.role_ids, self.by_clue)
        # role-10 四則：(A,A),(A,A),(A,A),(A,B)；role-00 一則 (A,A)
        expected = ["A", "A", "A", "A", "A", "A", "A", "B", "A", "A"]
        got = []
        for before, after in pairs:
            got += [before, after]
        self.assertEqual(got, expected)
        for role in self.role_ids:
            self.assertEqual(replayed_B[role], set(round_end_states[role]["B"]), role)


class ExportRoundTripTests(unittest.TestCase):
    """完整匯出路徑（N=12 小規模）：欄位、同步、無自環、sender 輪初擁有、快照、配置。"""

    @classmethod
    def setUpClass(cls):
        cls.parsed = fb.parse_venue_vectors(MATERIAL)
        cls.by_clue = cls.parsed["by_clue_id"]
        cls.trace = fb.run_simulation(N=12, rounds=4, seed=3, beta=1.0, q=0.8)
        cls.run_id = sb.run_id_for(3, 1.0, 12, 4, 0.8)
        cls.messages = sb.build_messages(cls.trace, cls.run_id)
        cls.snapshots = sb.build_snapshots(cls.trace, include_t0=True)
        cls.src = {c["clue_id"]: c["source_id"] for c in cls.trace["clues"]}

    def test_message_fields_present_and_ordered(self):
        self.assertTrue(self.messages)
        self.assertEqual(len(self.messages), 4 * 12)
        for row in self.messages:
            self.assertEqual(list(row.keys()), sb.MESSAGE_FIELDS)
            self.assertIn(row["receiver_vote_before"], ("A", "B", "C"))
            self.assertIn(row["receiver_vote_after"], ("A", "B", "C"))
            self.assertIn(row["clue_id"], {"clue-%02d" % i for i in range(1, 10)})

    def test_no_self_loop(self):
        for row in self.messages:
            self.assertNotEqual(row["sender"], row["receiver"], "no self-delivery")

    def test_sender_owns_clue_at_round_start(self):
        """同步性：所選線索必在 sender 輪初 K（無同輪轉發／無全域洩漏）。"""
        role_ids = self.trace["role_ids"]
        prev = self.trace["t0"]["states"]
        for t in range(1, 5):
            rows = [m for m in self.messages if m["round"] == t]
            for row in rows:
                sender_k = set(prev[row["sender"]]["K"])
                self.assertIn(row["clue_id"], sender_k,
                              "clue not in sender round-start K at t=%d" % t)
            prev = self.trace["rounds"][t - 1]["states"]

    def test_replay_matches_frozen_round_end(self):
        """build_messages 內建一致性已保證；此處再核對逐角色 B。"""
        role_ids = self.trace["role_ids"]
        for t in range(1, 5):
            round_trace = self.trace["rounds"][t - 1]
            prev = self.trace["t0"]["states"] if t == 1 else self.trace["rounds"][t - 2]["states"]
            _, replayed = sb.replay_round_votes(round_trace, prev, role_ids, self.by_clue)
            for role in role_ids:
                self.assertEqual(replayed[role], set(round_trace["states"][role]["B"]), role)

    def test_adoption_traceability(self):
        """adopt_outcome 只對同輪首次出現 True/False，其餘為 null；k_sender/k_receiver 為整數。"""
        for row in self.messages:
            if row["is_first_this_round"]:
                self.assertTrue(row["adopt_judged"])
                self.assertIn(row["adopt_outcome"], (True, False))
            else:
                self.assertFalse(row["adopt_judged"])
                self.assertIsNone(row["adopt_outcome"])
            self.assertIsInstance(row["k_sender"], int)
            self.assertIsInstance(row["k_receiver"], int)
            self.assertIsInstance(row["k_receiver_after"], int)

    def test_feedback_weight_before_after(self):
        """權重 = 1+βk，輪邊界生效；重複不增量（k_receiver_after >= k_receiver）。"""
        for row in self.messages:
            self.assertAlmostEqual(row["feedback_weight_before"], 1.0 + row["beta"] * row["k_receiver"])
            self.assertAlmostEqual(row["feedback_weight_after"], 1.0 + row["beta"] * row["k_receiver_after"])
            self.assertGreaterEqual(row["k_receiver_after"], row["k_receiver"])

    def test_snapshots_match_states_and_vote(self):
        role_ids = self.trace["role_ids"]
        snap_by_round = {}
        for s in self.snapshots:
            snap_by_round.setdefault(s["round"], {})[s["role"]] = s
        # t0
        self.assertEqual(len(self.snapshots), (4 + 1) * 12)
        for role in role_ids:
            t0 = snap_by_round[0][role]
            state0 = self.trace["t0"]["states"][role]
            self.assertEqual(t0["m"], sb._p_count(state0["B"], self.src))
            self.assertEqual(t0["k"], state0["k"])
            self.assertEqual(t0["received"], 0)
            self.assertEqual(t0["vote"], independent_vote(state0["B"], self.by_clue)[0])
        for t in range(1, 5):
            states = self.trace["rounds"][t - 1]["states"]
            for role in role_ids:
                s = snap_by_round[t][role]
                state = states[role]
                self.assertEqual(s["m"], sb._p_count(state["B"], self.src), (t, role))
                self.assertEqual(s["k"], state["k"], (t, role))
                self.assertEqual(s["received"], state["received"], (t, role))
                self.assertEqual(s["vote"], independent_vote(state["B"], self.by_clue)[0], (t, role))
                self.assertEqual(s["vote"], state["vote"], (t, role))

    def test_received_matches_messages_and_sums_to_N(self):
        """每輪各 receiver 收件數與快照 received 一致，且每輪 sum(received)==N。"""
        role_ids = self.trace["role_ids"]
        n = len(role_ids)
        snap_by_round = {}
        for s in self.snapshots:
            snap_by_round.setdefault(s["round"], {})[s["role"]] = s
        for t in range(1, 5):
            received = {role: 0 for role in role_ids}
            for row in self.messages:
                if row["round"] == t:
                    received[row["receiver"]] += 1
            self.assertEqual(sum(received.values()), n, (t, "sum(received)!=N"))
            for role in role_ids:
                self.assertEqual(received[role],
                                 snap_by_round[t][role]["received"], (t, role))

    def test_m_recomputed_from_t0_plus_adoptions(self):
        """從 t0 初始 B 疊加每輪 adopt_outcome is True 的新線索，重算 m 對齊快照。"""
        role_ids = self.trace["role_ids"]
        snap_by_round = {}
        for s in self.snapshots:
            snap_by_round.setdefault(s["round"], {})[s["role"]] = s
        B = {role: set(self.trace["t0"]["states"][role]["B"]) for role in role_ids}
        for t in range(1, 5):
            for row in self.messages:
                if row["round"] == t and row["adopt_outcome"] is True:
                    B[row["receiver"]].add(row["clue_id"])
            for role in role_ids:
                self.assertEqual(sb._p_count(B[role], self.src),
                                 snap_by_round[t][role]["m"], (t, role))

    def test_holdings_traceable_from_export(self):
        """按日誌追溯持卡：初始 4 卡 + 每輪 is_first 新卡，等於快照 k。"""
        initial = {role: 4 for role in self.trace["role_ids"]}
        seen = {role: set() for role in self.trace["role_ids"]}
        # 初始化持卡（config 可重建；此處由 t0 直接核對）
        for role in self.trace["role_ids"]:
            self.assertEqual(len(self.trace["t0"]["states"][role]["K"]), 4)
        snap_by_round = {}
        for s in self.snapshots:
            snap_by_round.setdefault(s["round"], {})[s["role"]] = s
        for t in range(1, 5):
            for row in [m for m in self.messages if m["round"] == t]:
                if row["is_first_this_round"]:
                    seen[row["receiver"]].add(row["clue_id"])
            for role in self.trace["role_ids"]:
                self.assertEqual(initial[role] + len(seen[role]),
                                 snap_by_round[t][role]["k"], (t, role))

    def test_config_manifest(self):
        cfg = sb.build_config(self.trace, self.run_id, FIXED_GIT_SHA, include_t0=True)
        self.assertEqual(cfg["git_sha"], FIXED_GIT_SHA)
        self.assertEqual(cfg["parameters"]["N"], 12)
        self.assertEqual(cfg["parameters"]["rounds"], 4)
        self.assertEqual(cfg["parameters"]["q"], 0.8)
        self.assertEqual(len(cfg["cards"]), 9)
        self.assertEqual(cfg["model"]["sha256"], "2f907f9a4657d1fa664e532e3e0e49ea501642d322ba6aa072ca70663d1116f5")
        self.assertEqual(cfg["material"]["sha256"], "2ffda5d74dc7fba9e44719c6564b17a0ef4eecdbb1abeae46c15a72dbd2849fe")
        # 圖：全互通無自環
        self.assertEqual(cfg["graph"]["nodes"], 12)
        self.assertFalse(cfg["graph"]["self_loop"])
        self.assertEqual(cfg["graph"]["possible_directed_edges"], 12 * 11)
        # 初始持有：3 共用 + 6 P 各 N/6=2 人
        self.assertEqual(len(cfg["initial_holdings"]["shared_clue_ids"]), 3)
        self.assertEqual(len(cfg["initial_holdings"]["private_groups"]), 6)
        for group in cfg["initial_holdings"]["private_groups"]:
            self.assertEqual(group["holder_count"], 2)


class DeterminismTests(unittest.TestCase):
    """同一版本+種子+條件，跨進程全輸出 SHA256 一致。"""

    def _run_cli(self, output_dir, seed, beta, rounds):
        proc = subprocess.run(
            [sys.executable, "-m", "src.sim_baseline_export",
             "--seed", str(seed), "--beta", str(beta),
             "--N", "12", "--rounds", str(rounds),
             "--output-dir", str(output_dir), "--git-sha", FIXED_GIT_SHA],
            cwd=str(ROOT), stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        self.assertEqual(proc.returncode, 0, proc.stderr.decode("utf-8", "replace"))
        return proc

    def test_cross_process_sha256_identical(self):
        with tempfile.TemporaryDirectory() as d1, tempfile.TemporaryDirectory() as d2:
            self._run_cli(d1, 0, 1, 5)
            self._run_cli(d2, 0, 1, 5)
            for name in ("messages.jsonl", "snapshots.jsonl", "config.json"):
                self.assertEqual(sha256_file(Path(d1) / name), sha256_file(Path(d2) / name), name)

    def test_no_timestamps_or_paths_in_output(self):
        with tempfile.TemporaryDirectory() as d1, tempfile.TemporaryDirectory() as d2:
            self._run_cli(d1, 2, 0, 4)
            self._run_cli(d2, 2, 0, 4)  # 不同輸出目錄 → 位元組仍一致
            for name in ("messages.jsonl", "snapshots.jsonl", "config.json"):
                a = (Path(d1) / name).read_bytes()
                b = (Path(d2) / name).read_bytes()
                self.assertEqual(a, b, name)


class PairedEnvironmentTests(unittest.TestCase):
    """配對環境：β0/β1 同種子共用外生 U；首輪（等 k）訊息一致；配置僅 beta/run_id 不同。"""

    def test_first_round_identical_and_config_differs_only_by_beta(self):
        t0 = fb.run_simulation(N=12, rounds=1, seed=7, beta=0.0, q=0.8)
        t1 = fb.run_simulation(N=12, rounds=1, seed=7, beta=1.0, q=0.8)
        key = lambda m: (m["sender"], m["receiver"], m["clue_id"])  # noqa: E731
        self.assertEqual([key(m) for m in t0["rounds"][0]["messages"]],
                         [key(m) for m in t1["rounds"][0]["messages"]])
        rid0 = sb.run_id_for(7, 0.0, 12, 1, 0.8)
        rid1 = sb.run_id_for(7, 1.0, 12, 1, 0.8)
        cfg0 = sb.build_config(t0, rid0, FIXED_GIT_SHA, include_t0=True)
        cfg1 = sb.build_config(t1, rid1, FIXED_GIT_SHA, include_t0=True)
        # 除 beta 與 run_id 外應完全相同
        for key in cfg0:
            if key in ("parameters", "run_id"):
                continue
            self.assertEqual(cfg0[key], cfg1[key], key)
        self.assertEqual(cfg0["parameters"]["beta"], 0.0)
        self.assertEqual(cfg1["parameters"]["beta"], 1.0)


class PerfTests(unittest.TestCase):
    """120×30×1 完整落盤 <10 秒（技術性能驗收，不冒充 v1 的 10 輪正式結果）。"""

    def test_120x30_lands_under_10s(self):
        with tempfile.TemporaryDirectory() as d:
            start = time.monotonic()
            proc = subprocess.run(
                [sys.executable, "-m", "src.sim_baseline_export",
                 "--seed", "0", "--beta", "1", "--N", "120", "--rounds", "30",
                 "--output-dir", str(d), "--git-sha", FIXED_GIT_SHA],
                cwd=str(ROOT), stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            elapsed = time.monotonic() - start
            self.assertEqual(proc.returncode, 0, proc.stderr.decode("utf-8", "replace"))
            messages = read_jsonl(Path(d) / "messages.jsonl")
            snapshots = read_jsonl(Path(d) / "snapshots.jsonl")
            self.assertEqual(len(messages), 120 * 30)
            self.assertEqual(len(snapshots), 120 * 31)  # 含 t0
            self.assertLess(elapsed, 10.0, "120×30×1 落盤應 <10s，實測 %.3fs" % elapsed)


if __name__ == "__main__":
    unittest.main()
