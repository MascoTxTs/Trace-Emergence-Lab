"""config_consumer 验收记录脚本（experiments/consumer-validation-2026-11-12）。

由 DeepWorks 于 2026-11-12 运行，只写本验收目录，不修改 src/tests/docs，不调用
会覆写旧报告的原验收驱动器。职责：

1. 用既有 Python 以 UTF-8 输出环境运行 unittest discover，保存命令、真实退出码
   与原始 stdout/stderr 字节。
2. 真实执行 config_gate 正常/故障各一次（output-dir 均为本目录下全新子目录）。
3. 接着各调用一次 config_consumer，保存 CLI 实际命令、真实退出码与原始
   stdout/stderr 字节。
4. 记录消费前后 RUN_DIR 文件清单与所有文件 SHA256（只读证据，不只是文字声称）。
5. 写 manifest.json：来源码哈希、实际命令、退出码、断言明细、总验收结果。
6. 总返回码取决于断言：全部通过返回 0，任一断言失败返回 1。绝不固定返回 0。
"""

import hashlib
import json
import os
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

FINAL_DIR = Path(__file__).resolve().parent
ROOT = FINAL_DIR.parent.parent

GATE_SCRIPT = ROOT / "src" / "config_gate.py"
CONSUMER_SCRIPT = ROOT / "src" / "config_consumer.py"
ORIGINAL_CANDIDATE = ROOT / "experiments" / "e06" / "candidate.json"
VALIDATOR = ROOT / "experiments" / "e06" / "validate_candidate.py"
FIXTURE = ROOT / "data" / "synthetic-evidence-e06.md"
ORIGINALS = [ORIGINAL_CANDIDATE, VALIDATOR, FIXTURE]

SOURCE_FILES = {
    "src/config_gate.py": GATE_SCRIPT,
    "src/config_consumer.py": CONSUMER_SCRIPT,
    "tests/test_config_gate.py": ROOT / "tests" / "test_config_gate.py",
    "tests/test_gate_regressions.py": ROOT / "tests" / "test_gate_regressions.py",
    "tests/test_config_consumer.py": ROOT / "tests" / "test_config_consumer.py",
    "tests/test_consumer_output.py": ROOT / "tests" / "test_consumer_output.py",
}

EXPECTED_ADMITTED = {"door_opened_at": "09:12", "pickup_deadline": "10:30"}

CHECKS = []
FAILED = []


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def inventory(run_dir: Path) -> dict:
    result = {}
    for path in sorted(run_dir.rglob("*")):
        if path.is_file():
            result[str(path.relative_to(run_dir)).replace("\\", "/")] = sha256_file(path)
    return result


def check(name: str, condition: bool, detail: str = "") -> bool:
    ok = bool(condition)
    CHECKS.append({"name": name, "ok": ok, "detail": detail})
    if not ok:
        FAILED.append(name)
    return ok


def make_fault_candidate(target: Path) -> None:
    data = json.loads(ORIGINAL_CANDIDATE.read_text(encoding="utf-8-sig"))
    data["config_record_ids"] = data["config_record_ids"] + ["kits_received_count"]
    target.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def main() -> int:
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    env = dict(os.environ)
    env["PYTHONUTF8"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"

    # ---- 1) unittest（UTF-8 输出环境，原始字节保存） ----
    ut_cmd = [sys.executable, "-m", "unittest", "discover", "-s", "tests", "-t", ".", "-v"]
    ut = subprocess.run(ut_cmd, cwd=str(ROOT), capture_output=True, timeout=600, env=env)
    (FINAL_DIR / "unittest.stdout.log").write_bytes(ut.stdout)
    (FINAL_DIR / "unittest.stderr.log").write_bytes(ut.stderr)
    check("unittest.exit_code_zero", ut.returncode == 0,
          "exit code: %r" % ut.returncode)

    originals_before = {str(p): sha256_file(p) for p in ORIGINALS}

    # ---- 2) 真实闸门：正常 ----
    normal_dir = FINAL_DIR / ("gate-normal-run-" + stamp)
    gate_normal_cmd = [sys.executable, str(GATE_SCRIPT), str(ORIGINAL_CANDIDATE),
                       "--output-dir", str(normal_dir), "--timeout", "30"]
    gn = subprocess.run(gate_normal_cmd, cwd=str(ROOT), capture_output=True, timeout=120, env=env)
    (FINAL_DIR / "gate-normal.cli.stdout.bin").write_bytes(gn.stdout)
    (FINAL_DIR / "gate-normal.cli.stderr.bin").write_bytes(gn.stderr)
    check("gate.normal.exit_zero", gn.returncode == 0, "exit code: %r" % gn.returncode)

    # ---- 3) 真实闸门：故障 ----
    fault_input = FINAL_DIR / ("fault-input-" + stamp + ".json")
    make_fault_candidate(fault_input)
    fault_dir = FINAL_DIR / ("gate-fault-run-" + stamp)
    gate_fault_cmd = [sys.executable, str(GATE_SCRIPT), str(fault_input),
                      "--output-dir", str(fault_dir), "--timeout", "30"]
    gf = subprocess.run(gate_fault_cmd, cwd=str(ROOT), capture_output=True, timeout=120, env=env)
    (FINAL_DIR / "gate-fault.cli.stdout.bin").write_bytes(gf.stdout)
    (FINAL_DIR / "gate-fault.cli.stderr.bin").write_bytes(gf.stderr)
    check("gate.fault.exit_one", gf.returncode == 1, "exit code: %r" % gf.returncode)

    # ---- 4) 消费者：正常 run ----
    normal_before = inventory(normal_dir)
    consumer_normal_cmd = [sys.executable, str(CONSUMER_SCRIPT), str(normal_dir)]
    cn = subprocess.run(consumer_normal_cmd, cwd=str(ROOT), capture_output=True, timeout=120, env=env)
    normal_after = inventory(normal_dir)
    (FINAL_DIR / "consumer-normal.cli.stdout.bin").write_bytes(cn.stdout)
    (FINAL_DIR / "consumer-normal.cli.stderr.bin").write_bytes(cn.stderr)
    check("consumer.normal.exit_zero", cn.returncode == 0, "exit code: %r" % cn.returncode)
    admitted_bytes = (normal_dir / "admitted-config.json").read_bytes()
    check("consumer.normal.stdout_equals_admitted", cn.stdout == admitted_bytes,
          "stdout %d bytes vs admitted %d bytes" % (len(cn.stdout), len(admitted_bytes)))
    try:
        value = json.loads(cn.stdout.decode("utf-8"))
        check("consumer.normal.admitted_two_values", value == EXPECTED_ADMITTED,
              json.dumps(value, ensure_ascii=False))
    except Exception as exc:
        check("consumer.normal.admitted_two_values", False, "parse failed: %s" % exc)
    check("consumer.normal.run_dir_unchanged", normal_before == normal_after,
          "diff files: %s" % sorted(set(normal_before) ^ set(normal_after)))

    # ---- 5) 消费者：故障 run ----
    fault_before = inventory(fault_dir)
    consumer_fault_cmd = [sys.executable, str(CONSUMER_SCRIPT), str(fault_dir)]
    cf = subprocess.run(consumer_fault_cmd, cwd=str(ROOT), capture_output=True, timeout=120, env=env)
    fault_after = inventory(fault_dir)
    (FINAL_DIR / "consumer-fault.cli.stdout.bin").write_bytes(cf.stdout)
    (FINAL_DIR / "consumer-fault.cli.stderr.bin").write_bytes(cf.stderr)
    check("consumer.fault.exit_nonzero", cf.returncode != 0, "exit code: %r" % cf.returncode)
    check("consumer.fault.stdout_empty", cf.stdout == b"", "stdout bytes: %d" % len(cf.stdout))
    check("consumer.fault.stderr_has_reason", len(cf.stderr) > 0, "stderr bytes: %d" % len(cf.stderr))
    check("consumer.fault.run_dir_unchanged", fault_before == fault_after,
          "diff files: %s" % sorted(set(fault_before) ^ set(fault_after)))

    # ---- 6) 原件未变 ----
    originals_after = {str(p): sha256_file(p) for p in ORIGINALS}
    check("originals_unchanged", originals_before == originals_after,
          "diff: %s" % [k for k in originals_before if originals_before[k] != originals_after[k]])

    # ---- 7) manifest 与返回码 ----
    overall = "pass" if not FAILED else "fail"
    code = 0 if not FAILED else 1
    manifest = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "python": {"executable": sys.executable, "version": sys.version},
        "root": str(ROOT),
        "acceptance_dir": str(FINAL_DIR),
        "unittest": {
            "command": ut_cmd, "cwd": str(ROOT), "exit_code": ut.returncode,
            "env": {"PYTHONUTF8": "1", "PYTHONIOENCODING": "utf-8"},
            "stdout_saved_to": "unittest.stdout.log", "stderr_saved_to": "unittest.stderr.log",
            "stdout_bytes": len(ut.stdout), "stderr_bytes": len(ut.stderr),
        },
        "gate_normal": {
            "command": gate_normal_cmd, "exit_code": gn.returncode,
            "stdout_saved_to": "gate-normal.cli.stdout.bin", "stderr_saved_to": "gate-normal.cli.stderr.bin",
            "output_dir": str(normal_dir),
        },
        "gate_fault": {
            "command": gate_fault_cmd, "exit_code": gf.returncode,
            "stdout_saved_to": "gate-fault.cli.stdout.bin", "stderr_saved_to": "gate-fault.cli.stderr.bin",
            "output_dir": str(fault_dir), "fault_input": str(fault_input),
        },
        "consumer_normal": {
            "command": consumer_normal_cmd, "exit_code": cn.returncode,
            "stdout_saved_to": "consumer-normal.cli.stdout.bin", "stderr_saved_to": "consumer-normal.cli.stderr.bin",
            "admitted_values": value if "value" in dir() else None,
            "run_dir_before": normal_before, "run_dir_after": normal_after,
            "run_dir_unchanged": normal_before == normal_after,
        },
        "consumer_fault": {
            "command": consumer_fault_cmd, "exit_code": cf.returncode,
            "stdout_saved_to": "consumer-fault.cli.stdout.bin", "stderr_saved_to": "consumer-fault.cli.stderr.bin",
            "stdout_empty": cf.stdout == b"",
            "run_dir_before": fault_before, "run_dir_after": fault_after,
            "run_dir_unchanged": fault_before == fault_after,
        },
        "sha256_sources": {rel: sha256_file(path) for rel, path in SOURCE_FILES.items()},
        "originals": {"before": originals_before, "after": originals_after,
                      "unchanged": originals_before == originals_after},
        "checks": CHECKS,
        "failed_checks": FAILED,
        "overall": overall,
        "record_script_exit_code": code,
    }
    (FINAL_DIR / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print("CONSUMER_CHECK: overall=%s failed=%d total=%d" % (overall, len(FAILED), len(CHECKS)))
    print("UNITTEST_EXIT:", ut.returncode)
    print("GATE_NORMAL_EXIT:", gn.returncode)
    print("GATE_FAULT_EXIT:", gf.returncode)
    print("CONSUMER_NORMAL_EXIT:", cn.returncode)
    print("CONSUMER_FAULT_EXIT:", cf.returncode)
    for name in FAILED:
        print("FAILED:", name)
    return code


if __name__ == "__main__":
    sys.exit(main())
