"""trace_viewer 新增只讀 network/snapshot API 的資料核對測試（新增，不修改原測試）。

期望值直接從原 trace 檔計算（不信任 viewer 自身輸出）；覆蓋 t0／中間／末輪、
非法參數、HTTP 方法、靜態白名單。網絡測試用臨時端口。
"""

import gzip
import hashlib
import http.client
import json
import sys
import threading
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src import trace_viewer as tv  # noqa: E402

SNAPSHOT = ROOT / "reports" / "information-feedback-q-sensitivity-review-2026-11-12" / "first-validation-failure"


def load_raw_trace(seed, beta):
    path = SNAPSHOT / ("seed-%02d-beta-%d-q1.0.trace.json.gz" % (seed, beta))
    return json.loads(gzip.decompress(path.read_bytes()).decode("utf-8"))


def trace_states(trace, t):
    return trace["t0"]["states"] if t == 0 else trace["rounds"][t - 1]["states"]


class NetworkApiTestCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.store = tv.DataStore()

    def _expected(self, seed, beta, t):
        trace = load_raw_trace(seed, beta)
        states = trace_states(trace, t)
        clues = {c["clue_id"]: c["source_id"] for c in trace["clues"]}
        nodes = {}
        for role in tv.ALL_ROLES:
            st = states[role]
            nodes[role] = {
                "k": int(st["k"]),
                "b": int(st["b"]),
                "m": sum(1 for c in st["B"] if not clues[c].startswith("C")),
                "vote": st["vote"],
                "received": int(st.get("received", 0)),
                "new_distinct": int(st.get("new_distinct", 0)),
            }
        edges = []
        if t > 0:
            for mi, m in enumerate(trace["rounds"][t - 1]["messages"]):
                edges.append((m["sender"], m["receiver"], clues[m["clue_id"]], mi))
        return nodes, edges, trace

    def test_t0_no_edges_120_nodes(self):
        data = self.store.network(2, 0, 0)
        self.assertEqual(len(data["nodes"]), 120)
        self.assertEqual(len(data["edges"]), 0)
        self.assertEqual(data["B_votes"], 0)
        self.assertEqual(data["t"], 0)

    def test_network_matches_trace_seed2_beta0(self):
        for t in (0, 1, 6, 10):
            data = self.store.network(2, 0, t)
            nodes, edges, trace = self._expected(2, 0, t)
            self.assertEqual(len(data["edges"]), 0 if t == 0 else 120, "t=%d" % t)
            by_role = {n["role"]: n for n in data["nodes"]}
            for role in tv.ALL_ROLES:
                exp = nodes[role]
                got = by_role[role]
                self.assertEqual(got["k"], exp["k"], "%s t%d k" % (role, t))
                self.assertEqual(got["b"], exp["b"], "%s t%d b" % (role, t))
                self.assertEqual(got["m"], exp["m"], "%s t%d m" % (role, t))
                self.assertEqual(got["vote"], exp["vote"], "%s t%d vote" % (role, t))
                self.assertEqual(got["received"], exp["received"], "%s t%d received" % (role, t))
            for i, edge in enumerate(data["edges"]):
                exp = edges[i]
                self.assertEqual(edge["sender"], exp[0])
                self.assertEqual(edge["receiver"], exp[1])
                self.assertEqual(edge["source_id"], exp[2])
                self.assertEqual(edge["message_index"], exp[3])

    def test_network_edge84_seed2_t6(self):
        data = self.store.network(2, 0, 6)
        edge = data["edges"][84]
        self.assertEqual(edge["sender"], "role-84")
        self.assertEqual(edge["receiver"], "role-01")
        self.assertEqual(edge["source_id"], "P2-L1")
        trace = load_raw_trace(2, 0)
        m84 = trace["rounds"][5]["messages"][84]
        self.assertEqual(edge["k_sender"], int(m84["k_sender"]))
        self.assertEqual(edge["k_receiver"], int(m84["k_receiver"]))
        self.assertEqual(edge["was_new"], bool(m84["was_new_at_round_start"]))

    def test_network_beta1_seed5_t10(self):
        data = self.store.network(5, 1, 10)
        self.assertEqual(data["B_votes"], 57)
        self.assertEqual(len(data["edges"]), 120)

    def test_network_all_seeds_beta1_t10(self):
        for seed in range(20):
            data = self.store.network(seed, 1, 10)
            self.assertEqual(len(data["nodes"]), 120, "seed %d" % seed)
            self.assertEqual(len(data["edges"]), 120, "seed %d" % seed)

    def test_network_t0_all_seeds_no_edges(self):
        for seed in (0, 2, 19):
            data = self.store.network(seed, 1, 0)
            self.assertEqual(data["edges"], [])

    def test_network_invalid_params_store(self):
        with self.assertRaises(tv.ParameterError):
            self.store.network(2, 0, 11)
        with self.assertRaises(tv.ParameterError):
            self.store.network(2, 0, -1)
        with self.assertRaises(tv.ViewerError):
            self.store.network(2, 2, 5)  # 無 beta=2 來源索引


class SnapshotApiTestCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.store = tv.DataStore()

    def _expected(self, seed, role, t):
        out = {}
        for beta in (0, 1):
            trace = load_raw_trace(seed, beta)
            st = trace_states(trace, t)[role]
            clues = {c["clue_id"]: c["source_id"] for c in trace["clues"]}
            out["beta%d" % beta] = {
                "k": int(st["k"]),
                "b": int(st["b"]),
                "m": sum(1 for c in st["B"] if not clues[c].startswith("C")),
                "vote": st["vote"],
                "K": sorted(clues[c] for c in st["K"]),
                "B": sorted(clues[c] for c in st["B"]),
            }
        return out

    def test_snapshot_seed2_role01(self):
        for t in (0, 1, 6, 10):
            data = self.store.snapshot(2, "role-01", t)
            exp = self._expected(2, "role-01", t)
            for beta in ("beta0", "beta1"):
                got = data["conditions"][beta]
                self.assertEqual(got["k"], exp[beta]["k"], "%s t%d" % (beta, t))
                self.assertEqual(got["m"], exp[beta]["m"], "%s t%d" % (beta, t))
                self.assertEqual(got["vote"], exp[beta]["vote"], "%s t%d" % (beta, t))
                self.assertEqual(got["K"], exp[beta]["K"], "%s t%d K" % (beta, t))
                self.assertEqual(got["B"], exp[beta]["B"], "%s t%d B" % (beta, t))

    def test_snapshot_seed19_role12_m_4_2(self):
        data = self.store.snapshot(19, "role-12", 10)
        self.assertEqual(data["conditions"]["beta0"]["m"], 4)
        self.assertEqual(data["conditions"]["beta1"]["m"], 2)
        self.assertEqual(data["conditions"]["beta0"]["received"]
                         + sum(1 for _ in []), data["conditions"]["beta0"]["received"])  # 欄位存在

    def test_snapshot_t0_initial(self):
        data = self.store.snapshot(13, "role-00", 0)
        self.assertEqual(data["conditions"]["beta0"]["k"], 4)
        self.assertEqual(data["conditions"]["beta0"]["b"], 4)

    def test_snapshot_invalid_params(self):
        with self.assertRaises(tv.ParameterError):
            self.store.snapshot(2, "role-01", 11)
        with self.assertRaises(tv.ParameterError):
            self.store.snapshot(2, "role-120", 5)


class StaticWhitelistTestCase(unittest.TestCase):
    """index.html 引用的全部靜態檔都在白名單且可 GET。"""

    @classmethod
    def setUpClass(cls):
        cls.store = tv.DataStore()
        cls.server = tv.create_server(host="127.0.0.1", port=0, store=cls.store)
        cls.port = cls.server.server_address[1]
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def request(self, method, path):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=15)
        conn.request(method, path)
        resp = conn.getresponse()
        body = resp.read()
        conn.close()
        return resp.status, body

    def test_static_whitelist_files(self):
        html = (ROOT / "src" / "viewer_static" / "index.html").read_text(encoding="utf-8")
        names = sorted(set(tv.STATIC_WHITELIST))
        self.assertIn("index.html", names)
        for name in ("style.css", "app.js", "starmap.js", "table.js", "role.js", "card.js", "sources.js", "motion.js"):
            self.assertIn(name, names)
            status, body = self.request("GET", "/" + name)
            self.assertEqual(status, 200, name)
            self.assertGreater(len(body), 0, name)
        # index.html 引用的每個 js/css 都對應白名單
        import re
        refs = re.findall(r'(?:src|href)="/([^"]+)"', html)
        for ref in refs:
            self.assertIn(ref, tv.STATIC_WHITELIST, ref)

    def test_network_snapshot_http(self):
        status, body = self.request("GET", "/api/network?seed=2&beta=0&t=6")
        self.assertEqual(status, 200)
        data = json.loads(body.decode("utf-8"))
        self.assertEqual(len(data["nodes"]), 120)
        status, body = self.request("GET", "/api/snapshot?seed=2&role=role-01&t=6")
        self.assertEqual(status, 200)
        data = json.loads(body.decode("utf-8"))
        self.assertEqual(data["conditions"]["beta0"]["m"], 4)
        self.assertEqual(data["conditions"]["beta1"]["m"], 3)

    def test_network_snapshot_methods_rejected(self):
        for method in ("POST", "PUT", "PATCH", "DELETE", "OPTIONS"):
            status, _ = self.request(method, "/api/network?seed=2&beta=0&t=6")
            self.assertEqual(status, 405, method)

    def test_network_snapshot_bad_params_400(self):
        for path in (
            "/api/network?seed=2&beta=2&t=6",
            "/api/network?seed=2&beta=0&t=11",
            "/api/network?seed=2&beta=0&t=abc",
            "/api/network?seed=2&beta=0",
            "/api/network?seed=2&beta=0&t=6&t=7",
            "/api/snapshot?seed=2&role=role-01&t=11",
            "/api/snapshot?seed=2&role=role-01",
            "/api/snapshot?seed=20&role=role-01&t=6",
            "/api/snapshot?seed=2&role=..%2fetc&t=6",
        ):
            status, body = self.request("GET", path)
            self.assertEqual(status, 400, path)
            self.assertIn(b"error", body)


class CardMessageFieldsTestCase(unittest.TestCase):
    """card API 每條邊帶原始 message JSON 與 hash，且與原 trace 一致。"""

    @classmethod
    def setUpClass(cls):
        cls.store = tv.DataStore()

    def test_seed2_role01_P2_edge_message_matches_trace(self):
        data = self.store.card_detail(2, "role-01", "P2-L1")
        last = data["conditions"]["beta0"]["path"][-1]
        self.assertEqual(last["role"], "role-01")
        self.assertEqual(last["t"], 6)
        trace = load_raw_trace(2, 0)
        original = trace["rounds"][5]["messages"][84]
        self.assertEqual(last["message"]["sender"], original["sender"])
        self.assertEqual(last["message"]["receiver"], original["receiver"])
        self.assertEqual(last["message"]["clue_id"], original["clue_id"])
        self.assertEqual(last["message_index"], 84)
        # counterpart 來自另一條件同 slot（sender 84 同輪）
        other = load_raw_trace(2, 1)
        counterpart = other["rounds"][5]["messages"][84]
        self.assertEqual(last["counterpart"]["message"]["clue_id"], counterpart["clue_id"])
        self.assertEqual(last["counterpart"]["source_id"], "C3-L1")
        # hash 指針存在且非空
        for key in ("gzip_sha256", "raw_json_sha256", "trace_pointer", "trace_location"):
            self.assertTrue(last[key], key)
            self.assertTrue(last["counterpart"][key], "counterpart " + key)

    def test_card_init_node_no_message_fields(self):
        data = self.store.card_detail(2, "role-01", "P2-L1")
        init = data["conditions"]["beta0"]["path"][0]
        self.assertEqual(init["kind"], "initialization")
        self.assertNotIn("message", init)

    def test_card_uncontacted_empty_path(self):
        data = self.store.card_detail(2, "role-01", "P2-L1")
        self.assertFalse(data["conditions"]["beta1"]["contacted"])
        self.assertEqual(data["conditions"]["beta1"]["path"], [])


if __name__ == "__main__":
    unittest.main()
