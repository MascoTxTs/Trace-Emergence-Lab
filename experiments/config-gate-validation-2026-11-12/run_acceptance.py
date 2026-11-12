"""config-gate 一次性验收驱动器（experiments/config-gate-validation-2026-11-12）。

由 DeepWorks 于 2026-11-12 运行。它真实调用新闸门 CLI 各一次（正常输入与故障输入），
保存 CLI 实际退出码与原始 stdout/stderr 字节，并根据真实断言返回退出码：
全部断言通过返回 0；任一断言失败返回 1。绝不固定返回 0。

驱动器还引用 unittest discovery 的已保存记录（unittest.command.json / unittest.stdout.log /
unittest.stderr.log），并复核三个原件执行前后 SHA256 未变。

运行方式（项目根目录）：
    python experiments/config-gate-validation-2026-11-12/run_acceptance.py
"""

import hashlib
import json
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

ACCEPT_DIR = Path(__file__).resolve().parent
ROOT = ACCEPT_DIR.parent.parent

GATE_SCRIPT = ROOT / "src" / "config_gate.py"
ORIGINAL_CANDIDATE = ROOT / "experiments" / "e06" / "candidate.json"
VALIDATOR = ROOT / "experiments" / "e06" / "validate_candidate.py"
FIXTURE = ROOT / "data" / "synthetic-evidence-e06.md"
ORIGINALS = [ORIGINAL_CANDIDATE, VALIDATOR, FIXTURE]

EXPECTED_ADMITTED = {"door_opened_at": "09:12", "pickup_deadline": "10:30"}

UNITTEST_COMMAND_FILE = ACCEPT_DIR / "unittest.command.json"

FAILURES = []
CHECKS = []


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
        FAILURES.append(name)
    return ok


def make_fault_candidate(target: Path) -> None:
    """复制候选并仅把 kits_received_count 追加进 config_record_ids，其余资料不变。"""
    data = json.loads(ORIGINAL_CANDIDATE.read_text(encoding="utf-8-sig"))
    data["config_record_ids"] = data["config_record_ids"] + ["kits_received_count"]
    target.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def run_cli(candidate: Path, output_dir: Path) -> subprocess.CompletedProcess:
    command = [
        sys.executable,
        str(GATE_SCRIPT),
        str(candidate),
        "--output-dir",
        str(output_dir),
        "--timeout",
        "30",
    ]
    return subprocess.run(command, cwd=str(ROOT), capture_output=True, timeout=120), command


def main() -> int:
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    print("acceptance driver: start")

    # ---- 0) unittest 记录（由 DeepWorks 先执行并保存） ----
    unittest_record = None
    if UNITTEST_COMMAND_FILE.is_file():
        unittest_record = json.loads(UNITTEST_COMMAND_FILE.read_text(encoding="utf-8"))
    check(
        "unittest.record_exists",
        unittest_record is not None,
        "unittest.command.json missing; run unittest discovery first",
    )
    if unittest_record is not None:
        check(
            "unittest.exit_code_zero",
            unittest_record.get("exit_code") == 0,
            "recorded exit code: %r" % unittest_record.get("exit_code"),
        )

    originals_before = {str(p): sha256_file(p) for p in ORIGINALS}

    # ---- 1) 正常输入：原候选 ----
    normal_dir = ACCEPT_DIR / ("normal-run-%s" % stamp)
    normal_proc, normal_command = run_cli(ORIGINAL_CANDIDATE, normal_dir)
    (ACCEPT_DIR / "normal.cli.stdout.bin").write_bytes(normal_proc.stdout)
    (ACCEPT_DIR / "normal.cli.stderr.bin").write_bytes(normal_proc.stderr)

    check("normal.exit_code_zero", normal_proc.returncode == 0,
          "actual exit code: %r" % normal_proc.returncode)
    admitted_path = normal_dir / "admitted-config.json"
    check("normal.admitted_config_exists", admitted_path.is_file(), str(admitted_path))
    admitted_bytes = admitted_path.read_bytes() if admitted_path.is_file() else b""
    check("normal.stdout_equals_admitted_bytes", normal_proc.stdout == admitted_bytes)
    check("normal.stdout_txt_equals_stdout_bytes",
          (normal_dir / "stdout.txt").is_file()
          and (normal_dir / "stdout.txt").read_bytes() == normal_proc.stdout)
    try:
        admitted_value = json.loads(admitted_bytes.decode("utf-8"))
        check("normal.admitted_object_equals_two_values", admitted_value == EXPECTED_ADMITTED,
              "parsed: %r" % admitted_value)
    except Exception as exc:
        check("normal.admitted_object_equals_two_values", False, "parse failed: %s" % exc)
    if (normal_dir / "execution.json").is_file():
        audit1 = json.loads((normal_dir / "execution.json").read_text(encoding="utf-8"))
        check("normal.audit_validator_exit_zero", audit1.get("validator_exit_code") == 0,
              audit1.get("validator_exit_code"))
        check("normal.audit_gate_exit_zero", audit1.get("gate_exit_code") == 0,
              audit1.get("gate_exit_code"))
        check("normal.audit_status_admitted", audit1.get("status") == "admitted",
              audit1.get("status"))
        check("normal.audit_published_true", audit1.get("admitted_published") is True)
        check("normal.snapshot_sha256_matches_original",
              audit1.get("snapshot", {}).get("sha256") == originals_before[str(ORIGINAL_CANDIDATE)])
    else:
        check("normal.audit_record_exists", False, "execution.json missing")

    # ---- 2) 故障输入：把 kits_received_count 加进准入列表 ----
    fault_input = ACCEPT_DIR / ("fault-input-candidate-%s.json" % stamp)
    make_fault_candidate(fault_input)
    fault_dir = ACCEPT_DIR / ("fault-run-%s" % stamp)
    fault_proc, fault_command = run_cli(fault_input, fault_dir)
    (ACCEPT_DIR / "fault.cli.stdout.bin").write_bytes(fault_proc.stdout)
    (ACCEPT_DIR / "fault.cli.stderr.bin").write_bytes(fault_proc.stderr)

    check("fault.exit_code_one", fault_proc.returncode == 1,
          "actual exit code: %r" % fault_proc.returncode)
    check("fault.stdout_empty", fault_proc.stdout == b"",
          "stdout length: %d" % len(fault_proc.stdout))
    check("fault.no_admitted_config", not (fault_dir / "admitted-config.json").exists())
    check("fault.stdout_txt_empty",
          (fault_dir / "stdout.txt").is_file() and (fault_dir / "stdout.txt").read_bytes() == b"")
    if (fault_dir / "execution.json").is_file():
        audit2 = json.loads((fault_dir / "execution.json").read_text(encoding="utf-8"))
        check("fault.audit_validator_exit_one", audit2.get("validator_exit_code") == 1,
              audit2.get("validator_exit_code"))
        check("fault.audit_gate_exit_one", audit2.get("gate_exit_code") == 1,
              audit2.get("gate_exit_code"))
        check("fault.audit_status_rejected", audit2.get("status") == "rejected",
              audit2.get("status"))
        check("fault.audit_published_false", audit2.get("admitted_published") is False)
    else:
        check("fault.audit_record_exists", False, "execution.json missing")

    # ---- 3) 原件未变 ----
    originals_after = {str(p): sha256_file(p) for p in ORIGINALS}
    check("originals_unchanged", originals_before == originals_after,
          "diff: %s" % [k for k in originals_before if originals_before[k] != originals_after[k]])

    # ---- 4) 报告与退出码 ----
    overall = "pass" if not FAILURES else "fail"
    driver_exit_code = 0 if not FAILURES else 1
    report = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "python": {"executable": sys.executable, "version": sys.version},
        "root": str(ROOT),
        "unittest": {"command_file": str(UNITTEST_COMMAND_FILE), "record": unittest_record},
        "normal_cli": {
            "command": normal_command,
            "cwd": str(ROOT),
            "exit_code": normal_proc.returncode,
            "stdout_saved_to": "normal.cli.stdout.bin",
            "stderr_saved_to": "normal.cli.stderr.bin",
            "output_dir": str(normal_dir),
            "fault_input": None,
        },
        "fault_cli": {
            "command": fault_command,
            "cwd": str(ROOT),
            "exit_code": fault_proc.returncode,
            "stdout_saved_to": "fault.cli.stdout.bin",
            "stderr_saved_to": "fault.cli.stderr.bin",
            "output_dir": str(fault_dir),
            "fault_input": str(fault_input),
        },
        "originals": {"before": originals_before, "after": originals_after,
                      "unchanged": originals_before == originals_after},
        "checks": CHECKS,
        "failed_checks": FAILURES,
        "overall": overall,
        "driver_exit_code": driver_exit_code,
    }
    (ACCEPT_DIR / "acceptance-report.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print("acceptance driver: overall=%s failed=%d total=%d" % (overall, len(FAILURES), len(CHECKS)))
    for name in FAILURES:
        print("FAILED:", name)
    return driver_exit_code


if __name__ == "__main__":
    sys.exit(main())
