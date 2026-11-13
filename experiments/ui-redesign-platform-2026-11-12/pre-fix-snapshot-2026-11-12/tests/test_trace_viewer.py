"""trace_viewer 只讀檢視器測試（新增，不修改原測試）。

覆蓋：來源完整性（含副本缺檔／hash 損壞拒絕）、20 摘要與 4/3/13、正/零/負差
案例、seed13 零差角色更替、seed2 role-01 P2 首次鏈與另一條件同 slot、seed19
role-12 缺卡、穩定票角色路徑、角色數字排序、參數白名單與路徑遍歷拒絕、
HTTP GET/HEAD 與 405、來源前後 hash 不變。網絡測試用臨時端口（port=0），
不佔預設端口；副本測試在臨時目錄，不改原件。
"""

import gzip
import hashlib
import http.client
import json
import shutil
import sys
import tempfile
import threading
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src import trace_viewer as tv  # noqa: E402

DIAG = ROOT / "reports" / "all-seed-q1-diagnosis-2026-11-12"
SNAPSHOT = ROOT / "reports" / "information-feedback-q-sensitivity-review-2026-11-12" / "first-validation-failure"


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def source_file_hashes():
    files = [
        DIAG / "summary.json",
        DIAG / "diagnosis.json.gz",
        DIAG / "artifact-manifest.json",
        DIAG / "role-comparison.csv",
        DIAG / "role-rounds.csv.gz",
        DIAG / "message-slot-comparison.csv.gz",
        DIAG / "seed-comparison.csv",
        ROOT / "experiments" / "configs" / "information-feedback-q-sensitivity-v1.json",
        ROOT / "experiments" / "information-feedback-q-sensitivity-revalidation-2026-11-12" / "results.json",
        ROOT / "data" / "drafts" / "venue-hidden-profile-v0.1.md",
        ROOT / "src" / "information_feedback.py",
    ]
    for name in sorted(SNAPSHOT.glob("*.trace.json.gz")):
        files.append(name)
    return {str(p): sha256_file(p) for p in files}


class DataStoreTestCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.store = tv.DataStore()

    def test_verifications_all_ok(self):
        self.assertTrue(self.store.verifications)
        self.assertTrue(all(v["ok"] for v in self.store.verifications))

    def test_config_anchor(self):
        prov = self.store.provenance()
        self.assertEqual(prov["config"]["sha256"], tv.FROZEN_CONFIG_SHA256)

    def test_overview_20_and_directions_4_3_13(self):
        ov = self.store.overview()
        self.assertEqual(len(ov["seeds"]), 20)
        self.assertEqual(ov["direction_counts"], {"positive": 4, "zero": 3, "negative": 13})

    def test_case_seed_values(self):
        ov = {s["seed"]: s for s in self.store.overview()["seeds"]}
        self.assertEqual(ov[5]["net_B_votes"], 8)
        self.assertEqual(ov[5]["B_votes_beta0"], 49)
        self.assertEqual(ov[5]["B_votes_beta1"], 57)
        self.assertEqual(ov[13]["net_B_votes"], 0)
        self.assertEqual(ov[13]["lost"], 11)
        self.assertEqual(ov[13]["gained"], 11)
        self.assertEqual(ov[2]["net_B_votes"], -8)
        self.assertEqual(ov[2]["choice_beta0"], "B")
        self.assertEqual(ov[2]["choice_beta1"], "A")
        self.assertEqual(ov[19]["net_B_votes"], -5)

    def test_seed13_roles_numeric_order_100_after_11(self):
        sd = self.store.seed_detail(13)
        self.assertEqual(len(sd["roles"]), 120)
        roles = [r["role"] for r in sd["roles"]]
        self.assertEqual(roles, ["role-%02d" % i for i in range(120)])
        self.assertLess(roles.index("role-11"), roles.index("role-100"))
        self.assertEqual(len(sd["groups"]["lost"]), 11)
        self.assertEqual(len(sd["groups"]["gained"]), 11)

    def test_seed2_role01_equal_receipts(self):
        rd = self.store.role_detail(2, "role-01")
        self.assertEqual(rd["comparison"]["received_beta0"], 12)
        self.assertEqual(rd["comparison"]["received_beta1"], 12)
        self.assertEqual(len(rd["timeline"]), 11)

    def test_seed2_role01_P2_first_arrival_chain(self):
        cd = self.store.card_detail(2, "role-01", "P2-L1")
        path = cd["conditions"]["beta0"]["path"]
        self.assertEqual(
            [(n["role"], n["t"], n["kind"]) for n in path],
            [("role-36", 0, "initialization"),
             ("role-84", 5, "first_delivery"),
             ("role-01", 6, "first_delivery")],
        )
        edge = path[-1]
        self.assertEqual(edge["sender"], "role-84")
        # 另一條件同 slot：送 C3 給同一角色，且為重複
        self.assertEqual(edge["counterpart"]["source_id"], "C3-L1")
        self.assertEqual(edge["counterpart"]["receiver"], "role-01")
        self.assertFalse(edge["counterpart"]["new"])
        # 父節點取得時間小於投遞輪次
        mid = path[1]
        self.assertLess(mid["parent_obtained_t"], mid["t"])
        self.assertEqual(mid["parent_obtained_t"], 0)
        # β1 下該角色未接觸 P2（未補造路徑）
        self.assertFalse(cd["conditions"]["beta1"]["contacted"])
        self.assertEqual(cd["conditions"]["beta1"]["path"], [])

    def test_seed19_role12_missing_P3_P6_in_beta1(self):
        rc = self.store.role_comparisons[(19, "role-12")]
        self.assertEqual(rc["present_only_beta0"], "P3-L1;P6-L1")
        for card in ("P3-L1", "P6-L1"):
            cd = self.store.card_detail(19, "role-12", card)
            self.assertFalse(cd["conditions"]["beta1"]["contacted"])
            self.assertEqual(cd["conditions"]["beta1"]["never_contacted_note"],
                             "10 輪內未接觸該卡，未補造路徑")

    def test_stable_role_paths_and_init_cards(self):
        rc = self.store.role_comparisons[(0, "role-00")]
        self.assertEqual(rc["group"], "stable_B")
        # 初始化卡（共同卡）可查：t0 init
        cd = self.store.card_detail(0, "role-00", "C1-L1")
        self.assertTrue(cd["conditions"]["beta0"]["contacted"])
        self.assertEqual(cd["conditions"]["beta0"]["path"][0]["kind"], "initialization")
        # 新卡路徑：P4-L1（該角色 β0 獨有）
        cdp = self.store.card_detail(0, "role-00", "P4-L1")
        path = cdp["conditions"]["beta0"]["path"]
        self.assertEqual(path[0]["kind"], "initialization")
        self.assertEqual(path[-1]["role"], "role-00")
        self.assertGreaterEqual(len(path), 2)

    def test_common_card_shows_t0_init(self):
        cd = self.store.card_detail(13, "role-00", "C1-L1")
        self.assertTrue(cd["card_meta"]["shared"])
        self.assertTrue(cd["conditions"]["beta0"]["initial_holder"])
        self.assertEqual(cd["conditions"]["beta0"]["path"][0]["t"], 0)


class ParameterValidationTestCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.store = tv.DataStore()

    def test_unknown_seed_role_card_rejected(self):
        for seed in ("20", "99", "-1", "abc", "1.5", ""):
            with self.assertRaises(tv.ParameterError):
                tv.ViewerHandler._parse_seed(seed)
        for role in ("role-120", "role-1", "role-9", "role-abc", "ROLE-01", "role-000"):
            with self.assertRaises(tv.ParameterError):
                tv.ViewerHandler._parse_role(role)
        with self.assertRaises(tv.ParameterError):
            self.store.card_detail(2, "role-01", "P7-L1")
        with self.assertRaises(tv.ParameterError):
            self.store.card_detail(2, "role-01", "C4-L1")

    def test_parameter_value_sanitization(self):
        for value in ("../etc", "..%2f..", "a/b", "a\\b", "..\\..", "x%00y", "%2e%2e"):
            with self.assertRaises(tv.ParameterError):
                tv.ViewerHandler._single({"seed": [value]}, "seed")


class SourceIntegrityTestCase(unittest.TestCase):
    """在臨時副本中驗證缺檔／hash 損壞會明確拒絕；不改原件。"""

    @staticmethod
    def _copy_env(tmp_root: Path):
        diag_copy = tmp_root / "reports" / "all-seed-q1-diagnosis-2026-11-12"
        diag_copy.parent.mkdir(parents=True, exist_ok=True)
        shutil.copytree(DIAG, diag_copy)
        snap_copy = tmp_root / "reports" / "information-feedback-q-sensitivity-review-2026-11-12" / "first-validation-failure"
        snap_copy.parent.mkdir(parents=True, exist_ok=True)
        shutil.copytree(SNAPSHOT, snap_copy)
        for rel in ("experiments/configs/information-feedback-q-sensitivity-v1.json",
                    "experiments/information-feedback-q-sensitivity-revalidation-2026-11-12/results.json",
                    "data/drafts/venue-hidden-profile-v0.1.md",
                    "src/information_feedback.py"):
            src = ROOT / rel
            dst = tmp_root / rel
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dst)
        return diag_copy

    def test_healthy_copy_loads(self):
        with tempfile.TemporaryDirectory() as tmp:
            diag_copy = self._copy_env(Path(tmp))
            store = tv.DataStore(diag_dir=diag_copy, project_root=Path(tmp))
            self.assertTrue(all(v["ok"] for v in store.verifications))
            self.assertEqual(len(store.overview()["seeds"]), 20)

    def test_missing_trace_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            self._copy_env(Path(tmp))
            victim = Path(tmp) / "reports" / "information-feedback-q-sensitivity-review-2026-11-12" / "first-validation-failure" / "seed-00-beta-0-q1.0.trace.json.gz"
            victim.unlink()
            with self.assertRaises(tv.SourceIntegrityError):
                tv.DataStore(diag_dir=Path(tmp) / "reports" / "all-seed-q1-diagnosis-2026-11-12",
                             project_root=Path(tmp))

    def test_corrupt_detail_hash_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            diag_copy = self._copy_env(Path(tmp))
            victim = diag_copy / "diagnosis.json.gz"
            victim.write_bytes(victim.read_bytes()[:500] + b"x" + victim.read_bytes()[501:])
            with self.assertRaises(tv.SourceIntegrityError):
                tv.DataStore(diag_dir=diag_copy, project_root=Path(tmp))

    def test_corrupt_trace_hash_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            self._copy_env(Path(tmp))
            victim = Path(tmp) / "reports" / "information-feedback-q-sensitivity-review-2026-11-12" / "first-validation-failure" / "seed-05-beta-1-q1.0.trace.json.gz"
            victim.write_bytes(victim.read_bytes() + b"y")
            with self.assertRaises(tv.SourceIntegrityError):
                tv.DataStore(diag_dir=Path(tmp) / "reports" / "all-seed-q1-diagnosis-2026-11-12",
                             project_root=Path(tmp))

    def test_corrupt_config_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            diag_copy = self._copy_env(Path(tmp))
            victim = Path(tmp) / "experiments" / "configs" / "information-feedback-q-sensitivity-v1.json"
            victim.write_bytes(victim.read_bytes()[:-1] + b"z")
            with self.assertRaises(tv.SourceIntegrityError):
                tv.DataStore(diag_dir=diag_copy, project_root=Path(tmp))


class HttpServerTestCase(unittest.TestCase):
    """HTTP smoke：臨時端口（port=0），不佔預設端口；請求後關閉。"""

    @classmethod
    def setUpClass(cls):
        cls.hashes_before = source_file_hashes()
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
        return resp.status, resp.getheaders(), body

    def test_get_overview(self):
        status, _, body = self.request("GET", "/api/overview")
        self.assertEqual(status, 200)
        data = json.loads(body.decode("utf-8"))
        self.assertEqual(len(data["seeds"]), 20)

    def test_head_ok_no_body(self):
        status, headers, body = self.request("HEAD", "/api/overview")
        self.assertEqual(status, 200)
        self.assertEqual(body, b"")
        self.assertTrue(any(h[0] == "Content-Type" for h in headers))

    def test_static_pages(self):
        status, _, body = self.request("GET", "/")
        self.assertEqual(status, 200)
        self.assertIn(b"Trace", body)
        status, _, body = self.request("GET", "/app.js")
        self.assertEqual(status, 200)
        status, _, body = self.request("GET", "/style.css")
        self.assertEqual(status, 200)

    def test_write_methods_rejected_405(self):
        for method in ("POST", "PUT", "PATCH", "DELETE", "OPTIONS"):
            status, _, body = self.request(method, "/api/overview")
            self.assertEqual(status, 405, method)
            data = json.loads(body.decode("utf-8"))
            self.assertEqual(data["code"], "method_not_allowed")

    def test_unknown_route_404(self):
        status, _, _ = self.request("GET", "/api/nonexistent")
        self.assertEqual(status, 404)

    def test_bad_parameters_400(self):
        paths = ("/api/seed?seed=20", "/api/seed?seed=abc",
                 "/api/role?seed=0&role=role-120",
                 "/api/card?seed=0&role=role-00&source_id=P9-L1",
                 "/api/role?seed=0",
                 "/api/seed?seed=0&seed=1",
                 "/api/seed?seed=../..",
                 "/api/role?seed=0&role=..%2fetc")
        for path in paths:
            status, _, body = self.request("GET", path)
            self.assertEqual(status, 400, path)
            self.assertIn(b"error", body)

    def test_api_flow_seed_role_card_provenance(self):
        status, _, body = self.request("GET", "/api/seed?seed=5")
        self.assertEqual(status, 200)
        data = json.loads(body.decode("utf-8"))
        self.assertEqual(len(data["roles"]), 120)

        status, _, body = self.request("GET", "/api/role?seed=13&role=role-00")
        self.assertEqual(status, 200)
        data = json.loads(body.decode("utf-8"))
        self.assertEqual(len(data["timeline"]), 11)

        status, _, body = self.request("GET", "/api/card?seed=2&role=role-01&source_id=P2-L1")
        self.assertEqual(status, 200)
        data = json.loads(body.decode("utf-8"))
        self.assertEqual(data["conditions"]["beta0"]["path"][-1]["counterpart"]["source_id"], "C3-L1")

        status, _, body = self.request("GET", "/api/provenance")
        self.assertEqual(status, 200)
        data = json.loads(body.decode("utf-8"))
        self.assertTrue(all(v["ok"] for v in data["verifications"]))

    def test_sources_unchanged_after_requests(self):
        self.assertEqual(source_file_hashes(), self.hashes_before)


if __name__ == "__main__":
    unittest.main()
