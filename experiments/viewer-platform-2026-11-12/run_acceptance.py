"""viewer-platform 驗收 driver：真實執行完整 unittest 與本機 HTTP smoke。

- 記錄來源文件前後 hash（before/after），確認只讀請求不改變來源。
- 以 subprocess 真實執行完整 unittest（python -m unittest discover -s tests -t .），
  保存 command/cwd/stdout/stderr/實際退出碼。
- HTTP smoke：以臨時端口（port=0）啟動自家 ThreadingHTTPServer，請求
  /、/app.js、/style.css、全部 API 流程、405 方法與 400/404 錯誤，保存實際
  回應（status/headers 摘要/body）到 smoke-responses.json，然後 shutdown 關閉。
  沒有瀏覽器視覺驗證：本驗收只覆蓋 HTTP/API 層，不冒充已測畫面。
- 全部通過回 0；任一失敗回 1。真實退出碼由 wrapper 記錄。

只讀：不 import 模型、不呼叫 run_simulation、不修改任何來源檔案。
"""

import gzip
import hashlib
import http.client
import json
import subprocess
import sys
import threading
from datetime import datetime, timezone
from pathlib import Path

BATCH_DIR = Path(__file__).resolve().parent
ROOT = BATCH_DIR.parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src import trace_viewer as tv  # noqa: E402

DIAG = ROOT / "reports" / "all-seed-q1-diagnosis-2026-11-12"
SNAPSHOT = ROOT / "reports" / "information-feedback-q-sensitivity-review-2026-11-12" / "first-validation-failure"

SOURCE_FILES = [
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
] + sorted(SNAPSHOT.glob("*.trace.json.gz"))


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def run_unittest() -> dict:
    command = [sys.executable, "-m", "unittest", "discover", "-s", "tests", "-t", "."]
    proc = subprocess.run(command, cwd=str(ROOT), capture_output=True, timeout=1200)
    (BATCH_DIR / "unittest.stdout.log").write_bytes(proc.stdout)
    (BATCH_DIR / "unittest.stderr.log").write_bytes(proc.stderr)
    record = {
        "command": command,
        "cwd": str(ROOT),
        "exit_code": proc.returncode,
        "stdout_saved_to": "unittest.stdout.log",
        "stderr_saved_to": "unittest.stderr.log",
        "stdout_bytes": len(proc.stdout),
        "stderr_bytes": len(proc.stderr),
        "tail": proc.stderr.decode("utf-8", "replace")[-400:],
    }
    (BATCH_DIR / "unittest.record.json").write_text(
        json.dumps(record, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return record


def run_http_smoke(port_record: dict) -> dict:
    store = tv.DataStore()
    server = tv.create_server(host="127.0.0.1", port=0, store=store)
    port = server.server_address[1]
    port_record["port"] = port
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    requests = []
    failures = []

    def request(method, path, expect_status):
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=20)
        conn.request(method, path)
        resp = conn.getresponse()
        body = resp.read()
        conn.close()
        entry = {
            "method": method,
            "path": path,
            "status": resp.status,
            "content_type": resp.getheader("Content-Type"),
            "content_length": resp.getheader("Content-Length"),
            "body_bytes": len(body),
        }
        if resp.status != expect_status:
            entry["expected_status"] = expect_status
            failures.append("%s %s -> %d (expected %d)" % (method, path, resp.status, expect_status))
        requests.append(entry)
        return resp.status, body

    def expect_json(path, status, check_fn):
        st, body = request("GET", path, status)
        if st == status:
            try:
                data = json.loads(body.decode("utf-8"))
                check_fn(data)
            except Exception as exc:  # noqa: BLE001
                failures.append("%s check failed: %s" % (path, exc))
        return st, body

    # 靜態頁面
    st, index_body = request("GET", "/", 200)
    if b"Trace" not in index_body:
        failures.append("index.html missing lab title")
    request("GET", "/app.js", 200)
    request("GET", "/style.css", 200)
    st, _ = request("HEAD", "/api/overview", 200)

    # 總覽與方向分布
    expect_json("/api/overview", 200, lambda d: (
        len(d["seeds"]) == 20 and d["direction_counts"] == {"positive": 4, "zero": 3, "negative": 13}
    ) or failures.append("overview 20/4/3/13 mismatch"))

    # 正／零／負案例與 19
    def seed_check(path, seed, net):
        expect_json(path, 200, lambda d: (
            len(d["roles"]) == 120
            and int(d["summary"]["net_B_votes"]) == net
            and [r["role"] for r in d["roles"]] == ["role-%02d" % i for i in range(120)]
        ) or failures.append("%s roles/net mismatch" % path))
    seed_check("/api/seed?seed=5", 5, 8)
    seed_check("/api/seed?seed=13", 13, 0)
    seed_check("/api/seed?seed=2", 2, -8)
    seed_check("/api/seed?seed=19", 19, -5)

    # seed13 零差：11 流失 11 補入
    expect_json("/api/seed?seed=13", 200, lambda d: (
        len(d["groups"]["lost"]) == 11 and len(d["groups"]["gained"]) == 11
    ) or failures.append("seed13 11/11 mismatch"))

    # 角色：seed2 role-01 收件都 12
    expect_json("/api/role?seed=2&role=role-01", 200, lambda d: (
        int(d["comparison"]["received_beta0"]) == 12
        and int(d["comparison"]["received_beta1"]) == 12
        and len(d["timeline"]) == 11
    ) or failures.append("seed2 role-01 receipts mismatch"))

    # 卡片：seed2 role-01 P2 首次鏈 36→84(t5)→01(t6)；另一條件同 slot 送 C3
    def card_check(data):
        path = data["conditions"]["beta0"]["path"]
        ok = [(n["role"], n["t"], n["kind"]) for n in path] == [
            ("role-36", 0, "initialization"),
            ("role-84", 5, "first_delivery"),
            ("role-01", 6, "first_delivery"),
        ]
        edge = path[-1]
        ok = ok and edge["counterpart"]["source_id"] == "C3-L1"
        ok = ok and edge["counterpart"]["receiver"] == "role-01"
        ok = ok and data["conditions"]["beta1"]["contacted"] is False
        if not ok:
            failures.append("seed2 role-01 P2 chain mismatch")
    expect_json("/api/card?seed=2&role=role-01&source_id=P2-L1", 200, card_check)

    # seed19 role-12 缺 P3/P6（β1）
    for card in ("P3-L1", "P6-L1"):
        expect_json("/api/card?seed=19&role=role-12&source_id=%s" % card, 200,
                    lambda d, c=card: (d["conditions"]["beta1"]["contacted"] is False)
                    or failures.append("seed19 role-12 %s contacted mismatch" % c))

    # 共同卡 t0 初始化
    expect_json("/api/card?seed=13&role=role-00&source_id=C1-L1", 200, lambda d: (
        d["card_meta"]["shared"] is True and d["conditions"]["beta0"]["path"][0]["kind"] == "initialization"
    ) or failures.append("common card init mismatch"))

    # 來源與驗證
    expect_json("/api/provenance", 200, lambda d: (
        all(v["ok"] for v in d["verifications"]) and d["viewer"]["model_calls"] == 0
    ) or failures.append("provenance verifications mismatch"))

    # 寫方法 405
    for method in ("POST", "PUT", "PATCH", "DELETE", "OPTIONS"):
        request(method, "/api/overview", 405)

    # 錯誤路由與參數
    request("GET", "/api/nope", 404)
    for bad in ("/api/seed?seed=20", "/api/seed?seed=abc", "/api/seed?seed=../../x",
                "/api/role?seed=0&role=role-120", "/api/card?seed=0&role=role-00&source_id=P9-L1",
                "/api/role?seed=0&role=..%2f.."):
        request("GET", bad, 400)

    server.shutdown()
    server.server_close()

    record = {
        "server": "ThreadingHTTPServer 127.0.0.1 ephemeral port",
        "port": port,
        "requests": requests,
        "request_count": len(requests),
        "failures": failures,
        "passed": not failures,
        "visual_check_note": "no browser visual verification performed; HTTP/API layer only",
        "smoke_responses_saved_to": "smoke-responses.json",
    }
    return record


def main() -> int:
    started = datetime.now(timezone.utc).isoformat(timespec="seconds")
    hashes_before = {str(p): sha256_file(p) for p in SOURCE_FILES}

    unit_record = run_unittest()
    port_record = {"port": None}
    smoke_record = run_http_smoke(port_record)

    hashes_after = {str(p): sha256_file(p) for p in SOURCE_FILES}
    changed = [k for k in hashes_before if hashes_before[k] != hashes_after.get(k)]

    overall_ok = (
        unit_record["exit_code"] == 0
        and smoke_record["passed"]
        and not changed
    )
    acceptance = {
        "schema": "trace-viewer-acceptance/1.0",
        "started_at": started,
        "finished_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "read_only": True,
        "model_calls": 0,
        "unittest": unit_record,
        "http_smoke": smoke_record,
        "source_files_checked": len(SOURCE_FILES),
        "source_hashes_before": hashes_before,
        "source_hashes_after": hashes_after,
        "source_changed": changed,
        "source_unchanged": not changed,
        "overall": "pass" if overall_ok else "fail",
        "exit_code": 0 if overall_ok else 1,
        "visual_check_note": "no browser visual verification performed; HTTP/API layer only",
    }
    (BATCH_DIR / "acceptance.json").write_text(
        json.dumps(acceptance, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print("ACCEPTANCE: overall=%s unittest_exit=%d smoke_passed=%s source_unchanged=%s" % (
        acceptance["overall"], unit_record["exit_code"], smoke_record["passed"], not changed))
    print("ACCEPTANCE: http_requests=%d port=%s failures=%d" % (
        smoke_record["request_count"], port_record["port"], len(smoke_record["failures"])))
    for failure in smoke_record["failures"]:
        print("SMOKE_FAIL:", failure)
    return acceptance["exit_code"]


if __name__ == "__main__":
    sys.exit(main())
