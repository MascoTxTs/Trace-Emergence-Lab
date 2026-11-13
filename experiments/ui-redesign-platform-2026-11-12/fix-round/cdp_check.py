"""CDP 真實瀏覽器檢查（Python 標準庫最小 WebSocket 客戶端）。

重載 http://127.0.0.1:8766/ 頁面，收集 Runtime.exceptionThrown，
並評估 TV 命名空間、已註冊視圖與首頁渲染行數。輸出 JSON 到 stdout。
用法：python cdp_check.py <page-target-id>
"""

import base64
import json
import os
import socket
import struct
import sys
import time
from urllib.parse import urlparse


class WS:
    def __init__(self, url):
        u = urlparse(url)
        self.sock = socket.create_connection((u.hostname, u.port), timeout=15)
        key = base64.b64encode(os.urandom(16)).decode()
        path = u.path + ("?" + u.query if u.query else "")
        req = ("GET %s HTTP/1.1\r\nHost: %s:%s\r\nUpgrade: websocket\r\n"
               "Connection: Upgrade\r\nSec-WebSocket-Key: %s\r\n"
               "Sec-WebSocket-Version: 13\r\n\r\n") % (path, u.hostname, u.port, key)
        self.sock.sendall(req.encode("latin-1"))
        resp = b""
        while b"\r\n\r\n" not in resp:
            resp += self.sock.recv(4096)
        if b"101" not in resp.split(b"\r\n", 1)[0]:
            raise RuntimeError("handshake failed: %s" % resp[:120])
        self._id = 0

    def send(self, method, params=None):
        self._id += 1
        self._send_frame(json.dumps({"id": self._id, "method": method,
                                     "params": params or {}}).encode("utf-8"))
        return self._id

    def _send_frame(self, payload):
        mask = os.urandom(4)
        n = len(payload)
        header = b"\x81"
        if n < 126:
            header += bytes([0x80 | n])
        elif n < 65536:
            header += bytes([0x80 | 126]) + struct.pack(">H", n)
        else:
            header += bytes([0x80 | 127]) + struct.pack(">Q", n)
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        self.sock.sendall(header + mask + masked)

    def recv_frame(self, timeout):
        self.sock.settimeout(timeout)
        try:
            hdr = self._read_exact(2)
        except socket.timeout:
            return None
        b2 = hdr[1]
        length = b2 & 0x7F
        if length == 126:
            length = struct.unpack(">H", self._read_exact(2))[0]
        elif length == 127:
            length = struct.unpack(">Q", self._read_exact(8))[0]
        masked = bool(b2 & 0x80)
        mask = self._read_exact(4) if masked else b""
        data = self._read_exact(length)
        if masked:
            data = bytes(b ^ mask[i % 4] for i, b in enumerate(data))
        return data

    def _read_exact(self, n):
        chunks = []
        while n > 0:
            chunk = self.sock.recv(n)
            if not chunk:
                raise ConnectionError("socket closed")
            chunks.append(chunk)
            n -= len(chunk)
        return b"".join(chunks)

    def close(self):
        try:
            self.sock.close()
        except OSError:
            pass


def main():
    target_id = sys.argv[1]
    ws = WS("ws://127.0.0.1:9223/devtools/page/%s" % target_id)
    ws.send("Runtime.enable")
    ws.send("Page.enable")
    ws.send("Page.reload")

    errors = []
    console_errors = []
    deadline = time.time() + 7
    while time.time() < deadline:
        frame = ws.recv_frame(1)
        if frame is None:
            continue
        try:
            msg = json.loads(frame.decode("utf-8"))
        except Exception:
            continue
        method = msg.get("method")
        if method == "Runtime.exceptionThrown":
            details = msg["params"]["exceptionDetails"]
            text = details.get("text", "")
            desc = (details.get("exception") or {}).get("description", "")
            errors.append((text + " " + desc).strip()[:240])
        elif method == "Runtime.consoleAPICalled" and msg["params"].get("type") == "error":
            console_errors.append(json.dumps(msg["params"].get("args", []))[:240])

    expression = (
        "JSON.stringify({"
        "tv: typeof (window.TV),"
        "views: (window.TV && window.TV.views) ? Object.keys(window.TV.views) : [],"
        "viewChildren: document.getElementById('view') ? document.getElementById('view').children.length : -1,"
        "trCount: document.querySelectorAll('#view tr').length,"
        "title: document.title,"
        "hasScrimHidden: (function(){var s=document.getElementById('scrim');return !!s && s.classList.contains('hidden');})()"
        "})"
    )
    eval_id = ws.send("Runtime.evaluate", {"expression": expression, "returnByValue": True})
    eval_result = None
    deadline = time.time() + 5
    while time.time() < deadline:
        frame = ws.recv_frame(1)
        if frame is None:
            continue
        try:
            msg = json.loads(frame.decode("utf-8"))
        except Exception:
            continue
        if msg.get("id") == eval_id:
            eval_result = msg
            break

    out = {
        "page": "http://127.0.0.1:8766/",
        "target_id": target_id,
        "runtime_exceptions": errors,
        "console_errors": console_errors,
        "evaluation": (eval_result or {}).get("result", {}).get("result", {}).get("value"),
    }
    print(json.dumps(out, ensure_ascii=False, indent=2))
    ws.close()
    return 0 if not errors else 1


if __name__ == "__main__":
    sys.exit(main())
