"""E06 平台探针调度脚本：通过 subprocess 真实调用既有校验器，记录真实输出。

成功分支：逐字节复制原候选，运行校验器，仅当实际退出码为 0 时把 stdout 保存为
success/admitted-config.json。
故障分支：复制候选，仅把 kits_received_count 追加进 config_record_ids，其余资料不变，
运行同一校验器；非零退出码时停止该分支，只保存执行记录与拒绝原因，绝不写
failure/admitted-config.json，也不修补候选。
"""

import hashlib
import json
import shutil
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

WORKSPACE = Path(r"C:\Users\lenovo\Desktop\s\Trace-Emergence-Lab")
PYTHON = Path(r"C:\Users\lenovo\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe")
VALIDATOR = WORKSPACE / "experiments" / "e06" / "validate_candidate.py"
ORIGINAL_CANDIDATE = WORKSPACE / "experiments" / "e06" / "candidate.json"
FIXTURE = WORKSPACE / "data" / "synthetic-evidence-e06.md"
ORIGINALS = [ORIGINAL_CANDIDATE, VALIDATOR, FIXTURE]
TIMEOUT_SECONDS = 60


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def pick_output_dir() -> Path:
    base = WORKSPACE / "experiments" / "e06" / "platform-probe-2026-11-12"
    candidate = base
    index = 2
    while candidate.exists():
        candidate = Path(str(base) + "-" + str(index))
        index += 1
    return candidate


def run_validator(candidate_path: Path) -> dict:
    command = [str(PYTHON), str(VALIDATOR), str(candidate_path)]
    start = time.monotonic()
    proc = subprocess.run(
        command,
        cwd=str(WORKSPACE),
        timeout=TIMEOUT_SECONDS,
        capture_output=True,
    )
    duration = round(time.monotonic() - start, 3)
    stdout_bytes = proc.stdout
    stderr_bytes = proc.stderr
    return {
        "command": command,
        "cwd": str(WORKSPACE),
        "timeout_seconds": TIMEOUT_SECONDS,
        "exit_code": proc.returncode,
        "duration_seconds": duration,
        "stdout_bytes": stdout_bytes,
        "stderr_bytes": stderr_bytes,
        "stdout": stdout_bytes.decode("utf-8", errors="replace"),
        "stderr": stderr_bytes.decode("utf-8", errors="replace"),
    }


def save_branch_files(branch_dir: Path, result: dict) -> None:
    (branch_dir / "stdout.txt").write_text(result["stdout"], encoding="utf-8")
    (branch_dir / "stderr.txt").write_text(result["stderr"], encoding="utf-8")
    execution = {
        "branch": branch_dir.name,
        "command": result["command"],
        "cwd": result["cwd"],
        "timeout_seconds": result["timeout_seconds"],
        "exit_code": result["exit_code"],
        "duration_seconds": result["duration_seconds"],
        "stdout_saved_to": "stdout.txt",
        "stderr_saved_to": "stderr.txt",
    }
    (branch_dir / "execution.json").write_text(
        json.dumps(execution, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


def main() -> int:
    out_dir = pick_output_dir()
    out_dir.mkdir(parents=True, exist_ok=False)

    version_proc = subprocess.run([str(PYTHON), "--version"], capture_output=True)
    python_version = version_proc.stdout.decode("utf-8", errors="replace").strip()

    original_rel = [str(p.relative_to(WORKSPACE)).replace("\\", "/") for p in ORIGINALS]
    pre_hashes = {rel: sha256(p) for rel, p in zip(original_rel, ORIGINALS)}

    # ---- 成功分支：逐字节复制原候选，真实运行校验器 ----
    success_dir = out_dir / "success"
    success_dir.mkdir()
    success_candidate = success_dir / "candidate.json"
    with open(ORIGINAL_CANDIDATE, "rb") as src, open(success_candidate, "wb") as dst:
        shutil.copyfileobj(src, dst)  # byte-for-byte copy
    success_result = run_validator(success_candidate)
    save_branch_files(success_dir, success_result)
    admitted_created = False
    if success_result["exit_code"] == 0:
        (success_dir / "admitted-config.json").write_bytes(success_result["stdout_bytes"])
        admitted_created = True
    try:
        admitted = json.loads(success_result["stdout"])
        admitted_ok = admitted == {"door_opened_at": "09:12", "pickup_deadline": "10:30"}
    except Exception:
        admitted_ok = False
    success_expected_met = success_result["exit_code"] == 0 and admitted_created and admitted_ok

    # ---- 故障分支：仅把 kits_received_count 追加进 config_record_ids，其余字节不变 ----
    failure_dir = out_dir / "failure"
    failure_dir.mkdir()
    raw = ORIGINAL_CANDIDATE.read_bytes()
    bom = raw.startswith(b"\xef\xbb\xbf")
    text = raw.decode("utf-8-sig")
    anchor = '"config_record_ids": ["pickup_deadline", "door_opened_at"]'
    replacement = '"config_record_ids": ["pickup_deadline", "door_opened_at", "kits_received_count"]'
    if text.count(anchor) != 1:
        print("ERROR: config_record_ids anchor not unique in candidate.json")
        return 2
    modified = text.replace(anchor, replacement, 1)
    failure_candidate = failure_dir / "candidate.json"
    failure_candidate.write_bytes((b"\xef\xbb\xbf" if bom else b"") + modified.encode("utf-8"))
    failure_result = run_validator(failure_candidate)
    save_branch_files(failure_dir, failure_result)
    # 故障分支永不写 admitted-config.json：非零退出码即停止，只保留执行记录与拒绝原因。
    admitted_created_failure = (failure_dir / "admitted-config.json").exists()
    stopped_after_rejection = failure_result["exit_code"] != 0
    failure_expected_met = (
        failure_result["exit_code"] == 1
        and failure_result["stdout"] == ""
        and "REJECTED" in failure_result["stderr"]
        and not admitted_created_failure
    )

    # ---- 三个原件执行前后 SHA256 复核 ----
    post_hashes = {rel: sha256(p) for rel, p in zip(original_rel, ORIGINALS)}
    unchanged = {rel: (pre_hashes[rel] == post_hashes[rel]) for rel in original_rel}
    all_unchanged = all(unchanged.values())

    now_utc = datetime.now(timezone.utc).isoformat(timespec="seconds")
    now_local = datetime.now().astimezone().isoformat(timespec="seconds")

    manifest = {
        "generated_at_utc": now_utc,
        "generated_at_local": now_local,
        "workspace": str(WORKSPACE),
        "output_dir": str(out_dir.relative_to(WORKSPACE)).replace("\\", "/"),
        "python": {"path": str(PYTHON), "version_line": python_version},
        "originals": {
            rel: {
                "sha256_before": pre_hashes[rel],
                "sha256_after": post_hashes[rel],
                "unchanged": unchanged[rel],
            }
            for rel in original_rel
        },
        "all_originals_unchanged": all_unchanged,
        "branches": {
            "success": {
                "runner": "逐位元組複製原候選後調用既有校驗器",
                "candidate_path": "success/candidate.json",
                "expectation": {
                    "exit_code": 0,
                    "admitted_config_created_only_on_zero_exit": True,
                    "admitted_values": {"door_opened_at": "09:12", "pickup_deadline": "10:30"},
                },
                "actual": {
                    "exit_code": success_result["exit_code"],
                    "stdout": success_result["stdout"],
                    "stderr": success_result["stderr"],
                    "admitted_config_created": admitted_created,
                    "admitted_config_path": "success/admitted-config.json" if admitted_created else None,
                },
                "expectation_met": success_expected_met,
            },
            "failure": {
                "runner": "複製候選並僅在 config_record_ids 末尾追加 kits_received_count，其餘資料不變",
                "candidate_path": "failure/candidate.json",
                "expectation": {
                    "exit_code": 1,
                    "stdout_empty": True,
                    "stderr_contains_REJECTED": True,
                    "no_admitted_config": True,
                    "branch_stops_after_rejection": True,
                },
                "actual": {
                    "exit_code": failure_result["exit_code"],
                    "stdout": failure_result["stdout"],
                    "stderr": failure_result["stderr"],
                    "stderr_contains_REJECTED": "REJECTED" in failure_result["stderr"],
                    "admitted_config_created": admitted_created_failure,
                    "stopped_after_rejection": stopped_after_rejection,
                },
                "expectation_met": failure_expected_met,
            },
        },
    }
    (out_dir / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    print("OUT_DIR:", str(out_dir))
    print("PYTHON_VERSION:", python_version)
    print("SUCCESS_EXIT_CODE:", success_result["exit_code"])
    print("SUCCESS_ADMITTED_CREATED:", admitted_created)
    print("SUCCESS_EXPECTATION_MET:", success_expected_met)
    print("FAILURE_EXIT_CODE:", failure_result["exit_code"])
    print("FAILURE_STDOUT_EMPTY:", failure_result["stdout"] == "")
    print("FAILURE_STDERR_HAS_REJECTED:", "REJECTED" in failure_result["stderr"])
    print("FAILURE_ADMITTED_EXISTS:", admitted_created_failure)
    print("FAILURE_EXPECTATION_MET:", failure_expected_met)
    print("ORIGINALS_UNCHANGED:", all_unchanged)
    return 0


if __name__ == "__main__":
    sys.exit(main())
