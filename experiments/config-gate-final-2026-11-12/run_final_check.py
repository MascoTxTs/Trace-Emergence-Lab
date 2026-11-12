"""config-gate 0.1.1 最终复验记录脚本（experiments/config-gate-final-2026-11-12）。

由 DeepWorks 于 2026-11-12 运行，仅负责真实执行与保存，不修改 src/tests/docs，
不调用会覆写旧报告的原验收驱动器。职责：

1. 用既有 Python 以 UTF-8 输出环境（PYTHONUTF8=1、PYTHONIOENCODING=utf-8）运行
   `unittest discover -s tests -t . -v`，保存命令、真实退出码与原始 stdout/stderr 字节。
2. 真实调用最后版本 CLI 各一次（正常候选与故障候选），output-dir 均为本目录下的
   全新子目录，保存 CLI 真实退出码与原始 stdout/stderr 字节。
3. 写 manifest.json：实际执行的命令、退出码、src/config_gate.py 与 tests 两档 SHA256、
   正常准入两值、故障无准入档、总验收断言结果。
4. 总返回码取决于断言：全部通过返回 0，任一断言失败返回 1。绝不固定返回 0。
"""

import hashlib
import json
import os
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

FINAL_DIR = Path(__file__).resolve().parent
ROOT = FINAL_DIR.parent.parent

GATE_SCRIPT = ROOT / "src" / "config_gate.py"
ORIGINAL_CANDIDATE = ROOT / "experiments" / "e06" / "candidate.json"
VALIDATOR = ROOT / "experiments" / "e06" / "validate_candidate.py"
FIXTURE = ROOT / "data" / "synthetic-evidence-e06.md"
ORIGINALS = [ORIGINAL_CANDIDATE, VALIDATOR, FIXTURE]

SHA256_FILES = {
    "src/config_gate.py": GATE_SCRIPT,
    "tests/test_config_gate.py": ROOT / "tests" / "test_config_gate.py",
    "tests/test_gate_regressions.py": ROOT / "tests" / "test_gate_regressions.py",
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


def check(name: str, condition: bool, detail: str = "") -> bool:
    ok = bool(condition)
    CHECKS.append({"name": name, "ok": ok, "detail": detail})
    if not ok:
        FAILED.append(name)
    return ok


def make_fault_candidate(target: Path) -> None:
    """复制原候选并仅把 kits_received_count 追加进 config_record_ids，其余资料不变。"""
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
          "exit code: %r; stderr bytes: %d" % (ut.returncode, len(ut.stderr)))

    originals_before = {str(p): sha256_file(p) for p in ORIGINALS}

    # ---- 2) 正常候选：真实调用 CLI，全新 output-dir ----
    normal_dir = FINAL_DIR / ("normal-run-" + stamp)
    normal_cmd = [sys.executable, str(GATE_SCRIPT), str(ORIGINAL_CANDIDATE),
                  "--output-dir", str(normal_dir), "--timeout", "30"]
    n = subprocess.run(normal_cmd, cwd=str(ROOT), capture_output=True, timeout=120, env=env)
    (FINAL_DIR / "normal.cli.stdout.bin").write_bytes(n.stdout)
    (FINAL_DIR / "normal.cli.stderr.bin").write_bytes(n.stderr)
    check("normal.exit_code_zero", n.returncode == 0, "exit code: %r" % n.returncode)

    admitted_path = normal_dir / "admitted-config.json"
    admitted_exists = admitted_path.is_file()
    check("normal.admitted_exists", admitted_exists, str(admitted_path))
    admitted_bytes = admitted_path.read_bytes() if admitted_exists else b""
    check("normal.cli_stdout_equals_admitted", admitted_exists and n.stdout == admitted_bytes,
          "stdout %d bytes vs admitted %d bytes" % (len(n.stdout), len(admitted_bytes)))
    admitted_value = None
    try:
        admitted_value = json.loads(admitted_bytes.decode("utf-8"))
        check("normal.admitted_two_values", admitted_value == EXPECTED_ADMITTED,
              json.dumps(admitted_value, ensure_ascii=False))
    except Exception as exc:
        check("normal.admitted_two_values", False, "parse failed: %s" % exc)

    # ---- 3) 故障候选：仅多加 UNKNOWN 物资数 ID ----
    fault_input = FINAL_DIR / ("fault-input-" + stamp + ".json")
    make_fault_candidate(fault_input)
    fault_dir = FINAL_DIR / ("fault-run-" + stamp)
    fault_cmd = [sys.executable, str(GATE_SCRIPT), str(fault_input),
                 "--output-dir", str(fault_dir), "--timeout", "30"]
    f = subprocess.run(fault_cmd, cwd=str(ROOT), capture_output=True, timeout=120, env=env)
    (FINAL_DIR / "fault.cli.stdout.bin").write_bytes(f.stdout)
    (FINAL_DIR / "fault.cli.stderr.bin").write_bytes(f.stderr)
    check("fault.exit_code_one", f.returncode == 1, "exit code: %r" % f.returncode)
    check("fault.cli_stdout_empty", f.stdout == b"", "stdout bytes: %d" % len(f.stdout))
    fault_admitted_absent = not (fault_dir / "admitted-config.json").exists()
    check("fault.no_admitted_config", fault_admitted_absent)

    # ---- 4) 原件未变 ----
    originals_after = {str(p): sha256_file(p) for p in ORIGINALS}
    check("originals_unchanged", originals_before == originals_after,
          "diff: %s" % [k for k in originals_before if originals_before[k] != originals_after[k]])

    # ---- 5) manifest 与返回码 ----
    overall = "pass" if not FAILED else "fail"
    code = 0 if not FAILED else 1
    manifest = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "python": {"executable": sys.executable, "version": sys.version},
        "root": str(ROOT),
        "final_dir": str(FINAL_DIR),
        "unittest": {
            "command": ut_cmd,
            "cwd": str(ROOT),
            "exit_code": ut.returncode,
            "env": {"PYTHONUTF8": "1", "PYTHONIOENCODING": "utf-8"},
            "stdout_saved_to": "unittest.stdout.log",
            "stderr_saved_to": "unittest.stderr.log",
            "stdout_bytes": len(ut.stdout),
            "stderr_bytes": len(ut.stderr),
        },
        "normal_cli": {
            "command": normal_cmd,
            "cwd": str(ROOT),
            "exit_code": n.returncode,
            "stdout_saved_to": "normal.cli.stdout.bin",
            "stderr_saved_to": "normal.cli.stderr.bin",
            "output_dir": str(normal_dir),
            "admitted_config_exists": admitted_exists,
            "admitted_values": admitted_value,
        },
        "fault_cli": {
            "command": fault_cmd,
            "cwd": str(ROOT),
            "exit_code": f.returncode,
            "stdout_saved_to": "fault.cli.stdout.bin",
            "stderr_saved_to": "fault.cli.stderr.bin",
            "output_dir": str(fault_dir),
            "fault_input": str(fault_input),
            "admitted_config_absent": fault_admitted_absent,
            "cli_stdout_empty": f.stdout == b"",
        },
        "sha256": {rel: sha256_file(path) for rel, path in SHA256_FILES.items()},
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
    print("FINAL_CHECK: overall=%s failed=%d total=%d" % (overall, len(FAILED), len(CHECKS)))
    print("UNITTEST_EXIT_CODE:", ut.returncode)
    print("NORMAL_CLI_EXIT_CODE:", n.returncode)
    print("FAULT_CLI_EXIT_CODE:", f.returncode)
    for name in FAILED:
        print("FAILED:", name)
    return code


if __name__ == "__main__":
    sys.exit(main())
