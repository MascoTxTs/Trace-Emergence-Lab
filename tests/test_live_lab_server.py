"""live_lab_server 的自动化测试（标准库 unittest）。

启动 create_server(port=0) 做端到端 HTTP 测试：
- GET / 与 GET /api/health 返回 200，首页包含 3 个控件与运行按钮。
- POST /api/run 三种网络形态均返回完整字段，端到端往返 < 500ms。
- 非法参数返回 400；路径穿越请求被安全拦截（不泄露源码）。

运行方式（项目根目录）：python -m unittest discover -s tests -t . -v
"""

from __future__ import annotations

import http.client
import json
import sys
import threading
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src.live_lab_server import create_server  # noqa: E402

TOPOLOGIES = ("all_to_all", "small_world_medium", "small_world_low")


class LiveLabServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = create_server(port=0)
        cls.host, cls.port = cls.server.server_address[:2]
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def _request(self, method, path, body=None):
        conn = http.client.HTTPConnection(self.host, self.port, timeout=10)
        headers = {}
        body_bytes = None
        if body is not None:
            body_bytes = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
            headers["Content-Length"] = str(len(body_bytes))
        conn.request(method, path, body=body_bytes, headers=headers)
        resp = conn.getresponse()
        data = resp.read()
        status = resp.status
        conn.close()
        return status, data

    # ---- GET --------------------------------------------------------------

    def test_health_returns_ok(self):
        status, data = self._request("GET", "/api/health")
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(data), {"status": "ok"})

    def test_index_contains_controls_and_run_button(self):
        status, data = self._request("GET", "/")
        self.assertEqual(status, 200)
        text = data.decode("utf-8")
        for needle in ("信息集中度", "新消息采纳率", "社交网络形态", "一键运行对比"):
            self.assertIn(needle, text, "首页应包含控件/按钮文案 %r" % needle)

    # ---- POST /api/run ------------------------------------------------------

    def test_run_three_topologies_with_complete_fields(self):
        for topo in TOPOLOGIES:
            body = {"beta": 1.0, "q": 0.8, "topology": topo, "seed": 2}
            start = time.perf_counter()
            status, data = self._request("POST", "/api/run", body=body)
            elapsed_ms = (time.perf_counter() - start) * 1000.0
            self.assertEqual(status, 200, topo)
            payload = json.loads(data)
            self.assertIn("parameters", payload)
            self.assertIn("elapsed_ms", payload)
            self.assertIn("baseline", payload)
            self.assertIn("current", payload)
            self.assertIn("diff", payload)
            self.assertLess(elapsed_ms, 500.0, "%s 端到端耗时 %.2fms" % (topo, elapsed_ms))
            for side in ("baseline", "current"):
                s = payload[side]
                self.assertEqual(len(s["b_votes"]), 10, "%s.%s 轮数" % (topo, side))
                self.assertEqual(len(s["b_share"]), 10)
                self.assertEqual(len(s["gini_series"]), 10)
                self.assertIn("final_choice", s)
                self.assertIn("outcome", s)
                self.assertIn("final_b_votes", s)
                self.assertIn("final_b_share", s)
                self.assertIn("gini_final", s)
            self.assertIn("gini_final", payload["diff"])
            self.assertIn("final_b_votes", payload["diff"])
            # 字段类型合理性
            self.assertIsInstance(payload["baseline"]["gini_final"], (int, float))

    # ---- 非法参数 ----------------------------------------------------------

    def test_invalid_params_return_400(self):
        cases = [
            {"beta": "x", "q": 0.8, "topology": "all_to_all", "seed": 2},
            {"beta": 3.0, "q": 0.8, "topology": "all_to_all", "seed": 2},
            {"beta": 1.0, "q": 1.5, "topology": "all_to_all", "seed": 2},
            {"beta": 1.0, "q": 0.8, "topology": "bogus", "seed": 2},
            {"beta": 1.0, "q": 0.8, "topology": "all_to_all", "seed": -1},
            {"beta": 1.0, "q": 0.8, "topology": "all_to_all"},  # 缺 seed
            {"beta": True, "q": 0.8, "topology": "all_to_all", "seed": 2},
            {"beta": 1.0, "q": 0.8, "topology": "all_to_all", "seed": 2.5},
        ]
        for body in cases:
            status, _ = self._request("POST", "/api/run", body=body)
            self.assertEqual(status, 400, "应拒绝 %r" % (body,))

    def test_invalid_json_returns_400(self):
        conn = http.client.HTTPConnection(self.host, self.port, timeout=10)
        conn.request("POST", "/api/run", body=b"{not json", headers={"Content-Type": "application/json"})
        resp = conn.getresponse()
        self.assertEqual(resp.status, 400)
        resp.read()
        conn.close()

    # ---- 路径穿越 / 白名单 -------------------------------------------------

    def test_path_traversal_blocked(self):
        for path in (
            "/../src/information_feedback.py",
            "/%2e%2e/src/information_feedback.py",
            "/..%2fsrc/information_feedback.py",
            "/live_lab/../../src/trace_viewer.py",
        ):
            status, data = self._request("GET", path)
            self.assertIn(status, (403, 404), "%s 应被拦截" % path)
            self.assertNotIn(b"def run_simulation", data, "%s 不应泄露源码" % path)
            self.assertNotIn(b"def create_server", data, "%s 不应泄露源码" % path)

    def test_non_whitelist_suffix_404(self):
        status, _ = self._request("GET", "/secret.txt")
        self.assertEqual(status, 404)

    def test_static_js_and_css_served(self):
        for path in ("/app.js", "/style.css"):
            status, data = self._request("GET", path)
            self.assertEqual(status, 200, path)
            self.assertGreater(len(data), 0, path)


if __name__ == "__main__":
    unittest.main()
