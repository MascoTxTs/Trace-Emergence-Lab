"""E06 配置准入闸门（config gate）。

把一次性探针整理成的可重用「准入与错误控制」层：排他输出目录、字节快照、
真实 subprocess 调用既有 E06 专用校验器、严格 JSON 准入判定、原始字节保存、
审计记录（execution.json）与同目录暂存文件原子发布准入档。

唯一后端仍是固定的 E06 专用校验器 experiments/e06/validate_candidate.py：
本闸门不宣称通用证据语义验证，不开放任意 shell 命令，也不新增第三方依赖。
每次只处理一份候选。

退出码：
  0  准入：校验器退出 0 且 stdout 为严格有效 JSON 对象（拒绝重复键、
     NaN/Infinity、非对象、非法 UTF-8）；准入档已原子发布。CLI 的 stdout 与
     admitted-config.json 均为校验器原始 stdout 字节。
  1  拒绝：校验器退出 1（其 stderr 含 REJECTED）；不发布准入档，CLI stdout 为空，
     不修补候选。
  2  闸门执行错误：超时、无法启动、其他非零退出、输出协议错误（校验器返回 0
     但 stdout 不是严格 JSON 对象）、读写失败、输出目录已存在、校验器或材料
     运行前后变化、审计记录无法写入、准入档发布失败等。失败时 CLI stdout 为空，
     不产生准入档，不回退旧产物。
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional, Tuple

GATE_NAME = "config-gate"
GATE_VERSION = "0.1.1"

PROJECT_ROOT = Path(__file__).resolve().parents[1]
VALIDATOR = PROJECT_ROOT / "experiments" / "e06" / "validate_candidate.py"
FIXTURE = PROJECT_ROOT / "data" / "synthetic-evidence-e06.md"

EXIT_ADMITTED = 0
EXIT_REJECTED = 1
EXIT_GATE_ERROR = 2

SNAPSHOT_NAME = "candidate.json"
STDOUT_NAME = "stdout.txt"
STDERR_NAME = "stderr.txt"
AUDIT_NAME = "execution.json"
ADMITTED_NAME = "admitted-config.json"
ADMITTED_TMP_NAME = "admitted-config.json.tmp"


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _reject_duplicate_object_pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate object key: %r" % key)
        result[key] = value
    return result


def _reject_json_constant(value):
    raise ValueError("invalid JSON constant: %s" % value)


def _finite_float(text):
    value = float(text)
    if not math.isfinite(value):
        raise ValueError("JSON number exceeds finite floating-point range")
    return value


def parse_strict_json_object(payload: bytes) -> Tuple[Optional[dict], Optional[str]]:
    """严格解析为 JSON 对象；非法 UTF-8、重复键、NaN/Infinity、非对象一律拒绝。

    返回 (解析结果或 None, 错误信息或 None)。
    """
    try:
        text = payload.decode("utf-8")
    except UnicodeDecodeError as exc:
        return None, "stdout is not valid UTF-8: %s" % exc
    try:
        value = json.loads(
            text,
            object_pairs_hook=_reject_duplicate_object_pairs,
            parse_constant=_reject_json_constant,
            parse_float=_finite_float,
        )
    except ValueError as exc:
        return None, "stdout is not valid strict JSON: %s" % exc
    if not isinstance(value, dict):
        return None, "stdout JSON is not an object (top-level type: %s)" % type(value).__name__
    return value, None


def note_error(message: str) -> None:
    print("%s: error: %s" % (GATE_NAME, message), file=sys.stderr)


def run_gate(candidate_path, output_dir, timeout_seconds: int) -> int:
    """对一份候选执行准入判定，返回退出码（0/1/2），不向 stdout 写任何内容。

    CLI 层负责在返回 0 时把 admitted-config.json 的原始字节写到 stdout。
    """
    candidate_path = Path(candidate_path).resolve()
    output_dir = Path(output_dir).resolve()

    if not candidate_path.is_file():
        note_error("candidate not found or not a file: %s" % candidate_path)
        return EXIT_GATE_ERROR
    if isinstance(timeout_seconds, bool) or not isinstance(timeout_seconds, int) or timeout_seconds <= 0:
        note_error("timeout must be a positive integer number of seconds, got: %r" % (timeout_seconds,))
        return EXIT_GATE_ERROR
    if output_dir.exists():
        note_error(
            "output directory already exists, refusing to reuse or overwrite: %s" % output_dir
        )
        return EXIT_GATE_ERROR

    started_at = now_iso()
    try:
        output_dir.mkdir(parents=True)
    except OSError as exc:
        note_error("cannot create output directory %s: %s" % (output_dir, exc))
        return EXIT_GATE_ERROR

    try:
        candidate_bytes = candidate_path.read_bytes()
    except OSError as exc:
        note_error("cannot read candidate %s: %s" % (candidate_path, exc))
        return EXIT_GATE_ERROR
    candidate_sha256 = sha256_bytes(candidate_bytes)

    try:
        validator_before = sha256_file(VALIDATOR)
        fixture_before = sha256_file(FIXTURE)
    except OSError as exc:
        note_error("cannot hash validator or fixture: %s" % exc)
        return EXIT_GATE_ERROR

    snapshot = output_dir / SNAPSHOT_NAME
    try:
        snapshot.write_bytes(candidate_bytes)
    except OSError as exc:
        note_error("cannot save candidate snapshot: %s" % exc)
        return EXIT_GATE_ERROR

    command = [sys.executable, str(VALIDATOR), str(snapshot)]
    cwd = str(PROJECT_ROOT)
    validator_exit_code = None
    stdout_bytes = b""
    stderr_bytes = b""
    timeout_expired = False
    start_error = None
    try:
        proc = subprocess.run(
            command, cwd=cwd, shell=False, capture_output=True, timeout=timeout_seconds
        )
        validator_exit_code = proc.returncode
        stdout_bytes = proc.stdout
        stderr_bytes = proc.stderr
    except subprocess.TimeoutExpired as exc:
        timeout_expired = True
        stdout_bytes = exc.stdout or b""
        stderr_bytes = exc.stderr or b""
    except OSError as exc:
        start_error = str(exc)

    try:
        (output_dir / STDOUT_NAME).write_bytes(stdout_bytes)
        (output_dir / STDERR_NAME).write_bytes(stderr_bytes)
    except OSError as exc:
        note_error("cannot save validator output: %s" % exc)
        return EXIT_GATE_ERROR

    try:
        validator_after = sha256_file(VALIDATOR)
        fixture_after = sha256_file(FIXTURE)
    except OSError as exc:
        note_error("cannot re-hash validator or fixture: %s" % exc)
        return EXIT_GATE_ERROR
    tools_unchanged = validator_before == validator_after and fixture_before == fixture_after

    admitted = False
    if start_error is not None:
        status = "gate_error"
        gate_exit_code = EXIT_GATE_ERROR
        reason = "validator could not be started: %s" % start_error
    elif timeout_expired:
        status = "gate_error"
        gate_exit_code = EXIT_GATE_ERROR
        reason = "validator timed out after %d seconds" % timeout_seconds
    elif not tools_unchanged:
        status = "gate_error"
        gate_exit_code = EXIT_GATE_ERROR
        reason = "validator or fixture changed during the run"
    elif validator_exit_code == 0:
        _, parse_error = parse_strict_json_object(stdout_bytes)
        if parse_error is None:
            admitted = True
            status = "admitted"
            gate_exit_code = EXIT_ADMITTED
            reason = "validator exited 0 with a strict JSON object payload"
        else:
            status = "gate_error"
            gate_exit_code = EXIT_GATE_ERROR
            reason = "validator exited 0 but stdout is not a strict JSON object: %s" % parse_error
    elif validator_exit_code == 1:
        status = "rejected"
        gate_exit_code = EXIT_REJECTED
        reason = "validator rejected the candidate (exit code 1)"
    else:
        status = "gate_error"
        gate_exit_code = EXIT_GATE_ERROR
        reason = "validator exited with unexpected code %r" % validator_exit_code

    audit = {
        "schema": "config-gate-audit/0.1.0",
        "gate_name": GATE_NAME,
        "gate_version": GATE_VERSION,
        "started_at": started_at,
        "ended_at": now_iso(),
        "command": command,
        "cwd": cwd,
        "shell": False,
        "python": {"executable": sys.executable, "version": sys.version},
        "timeout_seconds": timeout_seconds,
        "candidate": {"path": str(candidate_path), "sha256": candidate_sha256},
        "snapshot": {"path": SNAPSHOT_NAME, "sha256": candidate_sha256},
        "validator": {
            "path": str(VALIDATOR),
            "sha256_before": validator_before,
            "sha256_after": validator_after,
            "unchanged": validator_before == validator_after,
        },
        "fixture": {
            "path": str(FIXTURE),
            "sha256_before": fixture_before,
            "sha256_after": fixture_after,
            "unchanged": fixture_before == fixture_after,
        },
        "validator_exit_code": validator_exit_code,
        "timeout_expired": timeout_expired,
        "gate_exit_code": gate_exit_code,
        "status": status,
        "reason": reason,
        "validator_stdout_saved_to": STDOUT_NAME,
        "validator_stderr_saved_to": STDERR_NAME,
        "admitted_config_path": ADMITTED_NAME if admitted else None,
        # Success intent is audited before the final commit. Consumers must also
        # require the final admitted file: an audit alone is never a commit.
        "admitted_published": admitted,
        "output_dir": str(output_dir),
    }

    def write_audit():
        (output_dir / AUDIT_NAME).write_bytes(
            (json.dumps(audit, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
        )

    try:
        write_audit()
    except OSError as exc:
        note_error("cannot write audit record %s: %s" % (output_dir / AUDIT_NAME, exc))
        return EXIT_GATE_ERROR

    if admitted:
        tmp_path = output_dir / ADMITTED_TMP_NAME
        final_path = output_dir / ADMITTED_NAME
        try:
            tmp_path.write_bytes(stdout_bytes)
            os.replace(str(tmp_path), str(final_path))
        except OSError as exc:
            note_error("cannot publish admitted config: %s" % exc)
            audit["status"] = "gate_error"
            audit["gate_exit_code"] = EXIT_GATE_ERROR
            audit["reason"] = "admit payload valid but publishing failed: %s" % exc
            audit["admitted_config_path"] = None
            audit["admitted_published"] = False
            try:
                write_audit()
            except OSError:
                pass
            return EXIT_GATE_ERROR
        # Atomic publication is the final fallible storage step. Never write
        # an audit after committing a usable payload.

    return gate_exit_code


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog=GATE_NAME,
        description=(
            "E06 配置准入闸门：真实调用既有 E06 专用校验器，排他输出目录、"
            "字节快照、严格 JSON 准入判定、审计记录与原子发布。每次只处理一份候选。"
        ),
    )
    parser.add_argument("candidate", help="候选配置文件路径（必须存在的真实文件，每次一份）")
    parser.add_argument(
        "--output-dir",
        required=True,
        help="全新且排他的运行目录；已存在则退出 2，不覆盖任何内容、不借用旧准入档",
    )
    parser.add_argument(
        "--timeout",
        type=int,
        default=30,
        help="校验器超时秒数（正整数，默认 30）",
    )
    return parser


def main(argv=None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.timeout <= 0:
        parser.error("--timeout must be a positive integer")
    code = run_gate(args.candidate, args.output_dir, args.timeout)
    if code == EXIT_ADMITTED:
        try:
            admitted_bytes = (Path(args.output_dir) / ADMITTED_NAME).read_bytes()
        except OSError as exc:
            note_error("cannot read admitted config for stdout: %s" % exc)
            return EXIT_GATE_ERROR
        sys.stdout.buffer.write(admitted_bytes)
        sys.stdout.buffer.flush()
    return code


if __name__ == "__main__":
    sys.exit(main())
