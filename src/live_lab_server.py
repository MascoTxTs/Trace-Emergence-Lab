"""独立实时交互实验台后端（冲刺升级第 2 步，仅新建文件）。

使用 Python 标准库 http.server.ThreadingHTTPServer，绑定 127.0.0.1，默认端口 8768。
提供 3 个接口：

- ``GET /`` 及 ``live_lab/`` 下静态文件服务（仅白名单后缀 .html/.css/.js，严格拦截路径穿越）。
- ``GET /api/health`` 返回 ``{"status": "ok"}``。
- ``POST /api/run`` 实时调用 src.network_topology_experiment.run_comparison，返回
  均等基线(β=0) vs 当前设定的 1–10 轮 B 票走势、最终群体选择、信息分布差距(gini_k)
  及其差值，以及本次计算耗时 elapsed_ms。

安全约定：静态文件解析相对 live_lab/ 目录，任何 ``..`` 路径段（含 URL 编码 ``%2e``）
一律 403；非白名单后缀 404；POST /api/run 对 beta/q/topology/seed 做严格校验，非法 400。

仅使用标准库；不改动 src/information_feedback.py、src/trace_viewer.py 及任何既有文件。
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Optional, Tuple
from urllib.parse import unquote, urlparse

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src.network_topology_experiment import run_comparison  # noqa: E402
from src.information_feedback import SimulationError  # noqa: E402

LIVE_LAB_DIR = ROOT / "live_lab"
ALLOWED_SUFFIXES = {".html", ".css", ".js"}
CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
}
ALLOWED_TOPOLOGIES = {"all_to_all", "small_world_medium", "small_world_low"}
MAX_BODY_BYTES = 1_000_000


def _outcome(final: dict) -> str:
    """最终群体选择的展示标签：A / B / C / 平票。"""
    counts = final["plurality"]
    max_votes = max(counts.values()) if counts else 0
    winners = [k for k, v in counts.items() if v == max_votes]
    return "tie" if len(winners) > 1 else final["choice"]


def _format_side(side: dict) -> dict:
    final = side["final"]
    return {
        "beta": side["beta"],
        "b_votes": side["b_votes_by_round"],
        "b_share": side["b_share_by_round"],
        "final_choice": final["choice"],
        "outcome": _outcome(final),
        "final_plurality": final["plurality"],
        "final_b_votes": side["b_votes_by_round"][-1],
        "final_b_share": side["b_share_by_round"][-1],
        "gini_final": side["gini_k_by_round"][-1],
        "gini_series": side["gini_k_by_round"],
        "std_series": side["std_k_by_round"],
        "mean_k_series": side["mean_k_by_round"],
        "t0": side["t0"],
        "loss": final["loss"],
    }


def _build_run_payload(result: dict, elapsed_ms: float) -> dict:
    baseline = _format_side(result["baseline"])
    current = _format_side(result["current"])
    return {
        "parameters": result["parameters"],
        "network": result["network"],
        "elapsed_ms": round(elapsed_ms, 2),
        "baseline": baseline,
        "current": current,
        "diff": {
            "gini_final": round(current["gini_final"] - baseline["gini_final"], 6),
            "final_b_votes": current["final_b_votes"] - baseline["final_b_votes"],
            "final_b_share": round(current["final_b_share"] - baseline["final_b_share"], 6),
        },
    }


class LiveLabHandler(BaseHTTPRequestHandler):
    """请求处理器：静态文件（白名单 + 穿越拦截）、health、run 三组路由。"""

    server_version = "LiveLab/0.1"

    # ---- 基础工具 ---------------------------------------------------------

    def _send_json(self, status: int, obj) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt, *args):  # 静默默认访问日志，避免单测噪音
        pass

    # ---- GET --------------------------------------------------------------

    def do_GET(self) -> None:
        path = urlparse(self.path).path
        if path == "/api/health":
            self._send_json(200, {"status": "ok"})
            return
        if path.startswith("/api/"):
            self._send_json(404, {"error": "not found"})
            return
        self._serve_static(path)

    # ---- POST -------------------------------------------------------------

    def do_POST(self) -> None:
        path = urlparse(self.path).path
        if path != "/api/run":
            self._send_json(404, {"error": "not found"})
            return
        self._handle_run()

    # ---- 静态文件（白名单 + 穿越拦截） -----------------------------------

    def _serve_static(self, path: str) -> None:
        if path in ("", "/"):
            path = "/index.html"
        decoded = unquote(path).replace("\\", "/")
        segments = [seg for seg in decoded.split("/") if seg not in ("", ".")]
        # 严格拦截路径穿越：任何 ".." 段直接 403
        if any(seg == ".." for seg in segments):
            self._send_json(403, {"error": "forbidden"})
            return
        suffix = Path(decoded).suffix.lower()
        if suffix not in ALLOWED_SUFFIXES:
            self._send_json(404, {"error": "not found"})
            return
        rel = "/".join(segments)
        candidate = (LIVE_LAB_DIR / rel).resolve()
        live_root = LIVE_LAB_DIR.resolve()
        if candidate != live_root and not str(candidate).startswith(str(live_root) + "\\"):
            self._send_json(403, {"error": "forbidden"})
            return
        if not candidate.is_file():
            self._send_json(404, {"error": "not found"})
            return
        data = candidate.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", CONTENT_TYPES[suffix])
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    # ---- POST /api/run ----------------------------------------------------

    def _handle_run(self) -> None:
        raw = self._read_body()
        if raw is None:
            self._send_json(400, {"error": "invalid request body"})
            return
        try:
            data = json.loads(raw.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            self._send_json(400, {"error": "invalid JSON"})
            return
        if not isinstance(data, dict):
            self._send_json(400, {"error": "body must be a JSON object"})
            return

        for field in ("beta", "q", "topology", "seed"):
            if field not in data:
                self._send_json(400, {"error": "missing field: %s" % field})
                return

        params = self._validate_params(data)
        if params is None:
            return  # 校验失败时已返回 400

        beta, q, topology, seed = params
        start = time.perf_counter()
        try:
            result = run_comparison(beta=beta, q=q, topology=topology, seed=seed,
                                    N=12, rounds=10)
        except SimulationError as exc:
            self._send_json(400, {"error": str(exc)})
            return
        except Exception:  # noqa: BLE001 - 兜底，避免泄露内部堆栈
            self._send_json(500, {"error": "internal error"})
            return
        elapsed_ms = (time.perf_counter() - start) * 1000.0
        self._send_json(200, _build_run_payload(result, elapsed_ms))

    def _read_body(self) -> Optional[bytes]:
        length_header = self.headers.get("Content-Length")
        if length_header is None:
            return None
        try:
            length = int(length_header)
        except ValueError:
            return None
        if length <= 0 or length > MAX_BODY_BYTES:
            return None
        return self.rfile.read(length)

    def _validate_params(self, data: dict) -> Optional[Tuple[float, float, str, int]]:
        """严格参数校验；失败时写 400 响应并返回 None。"""
        beta = data["beta"]
        if isinstance(beta, bool) or not isinstance(beta, (int, float)):
            self._send_json(400, {"error": "beta must be a number"})
            return None
        beta = float(beta)
        if not (0.0 <= beta <= 2.0):
            self._send_json(400, {"error": "beta must be within [0, 2]"})
            return None

        q = data["q"]
        if isinstance(q, bool) or not isinstance(q, (int, float)):
            self._send_json(400, {"error": "q must be a number"})
            return None
        q = float(q)
        if not (0.0 <= q <= 1.0):
            self._send_json(400, {"error": "q must be within [0, 1]"})
            return None

        topology = data["topology"]
        if not isinstance(topology, str) or topology not in ALLOWED_TOPOLOGIES:
            self._send_json(400, {"error": "invalid topology"})
            return None

        seed = data["seed"]
        if isinstance(seed, bool) or not isinstance(seed, int):
            self._send_json(400, {"error": "seed must be an integer"})
            return None
        if seed < 0:
            self._send_json(400, {"error": "seed must be non-negative"})
            return None

        return beta, q, topology, seed


def create_server(port: int = 8768, bind: str = "127.0.0.1") -> ThreadingHTTPServer:
    """创建 LiveLab 服务器（port=0 时由系统分配空闲端口，供单测使用）。"""
    return ThreadingHTTPServer((bind, port), LiveLabHandler)


def _configure_utf8_output() -> None:
    """Windows 下 stdout/stderr 可能为 cp950/cp936，中文启动信息需强制 UTF-8 输出。"""
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:  # noqa: BLE001 - 非关键，失败则沿用默认编码
            pass


def _main() -> int:
    parser = argparse.ArgumentParser(description="实时交互实验台后端（默认 8768）")
    parser.add_argument("--port", type=int, default=8768, help="监听端口（默认 8768）")
    parser.add_argument("--bind", default="127.0.0.1", help="绑定地址（默认 127.0.0.1）")
    args = parser.parse_args()

    _configure_utf8_output()

    server = create_server(port=args.port, bind=args.bind)
    host, actual_port = server.server_address[:2]
    print("LiveLab 实时实验台已启动：http://%s:%d/  (Ctrl+C 停止)" % (host, actual_port), flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(_main())
