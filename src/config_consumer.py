"""E06 配置最小只读消费者（config consumer）。

只读 RUN_DIR 内固定文件名：execution.json、candidate.json、stdout.txt、
admitted-config.json。不执行校验器/模型/模拟，不写入或修改 RUN_DIR 任何内容，
不跟随审计内指向的任意文件路径，不 fallback 到其他目录。

本消费者只做「本次产物」的一致性检查：审计声明、候选快照、保存的校验器
stdout 与最终准入档彼此印证。它不重新读取审计里指向的外部原始资料，也不宣称
防伪签名或现实有效性。审计只是发布意图：缺最终准入档一律拒绝。

CLI：python src/config_consumer.py RUN_DIR
可 import：read_admitted_config(run_dir) -> dict（失败抛 ConsumerError）。

退出码：
  0  消费成功：一致性检查全部通过，stdout 只输出准入 JSON（准入档原始字节）。
  1  拒绝：审计显示非 admitted、缺最终准入档、或 RUN_DIR 内容与审计声明不一致
     （哈希、字节、字段值不符）。拒绝配置不能进入下游。
  2  执行/协议错误：RUN_DIR 不存在、必需文件缺失、审计不是严格 JSON（重复键、
     NaN/Infinity/溢位、非法 UTF-8）、审计 schema 或 gate_name 不符。
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path
from typing import Optional, Tuple

PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from src.config_gate import GATE_NAME, parse_strict_json_object, sha256_bytes  # noqa: E402

CONSUMER_NAME = "config-consumer"
CONSUMER_VERSION = "0.1.1"

AUDIT_SCHEMA = "config-gate-audit/0.1.0"
AUDIT_NAME = "execution.json"
SNAPSHOT_NAME = "candidate.json"
STDOUT_NAME = "stdout.txt"
ADMITTED_NAME = "admitted-config.json"

EXIT_OK = 0
EXIT_REJECTED = 1
EXIT_ERROR = 2


class ConsumerError(Exception):
    """消费失败：exit_code 为 1（拒绝）或 2（执行/协议错误）。"""

    def __init__(self, exit_code: int, message: str):
        super().__init__(message)
        self.exit_code = exit_code


def _read_required(path: Path) -> bytes:
    if not path.is_file():
        raise ConsumerError(EXIT_ERROR, "missing required file: %s" % path.name)
    try:
        return path.read_bytes()
    except OSError as exc:
        raise ConsumerError(EXIT_ERROR, "cannot read %s: %s" % (path.name, exc))


def _require_string(value, field: str) -> str:
    if not isinstance(value, str):
        raise ConsumerError(EXIT_REJECTED, "audit %s must be a string, got %r" % (field, value))
    return value


def _read_checked_config(run_dir) -> Tuple[dict, bytes]:
    """只读消费一份闸门运行产物；成功返回准入 JSON dict，失败抛 ConsumerError。

    契约：仅读 RUN_DIR 内固定文件名；审计与准入档使用严格 JSON 解析
    （复用闸门的 parse_strict_json_object，拒绝重复键、NaN/Infinity/溢位、非法 UTF-8）。
    """
    run_dir = Path(run_dir).resolve()
    if not run_dir.is_dir():
        raise ConsumerError(EXIT_ERROR, "run dir not found or not a directory: %s" % run_dir)

    audit_path = run_dir / AUDIT_NAME
    candidate_path = run_dir / SNAPSHOT_NAME
    stdout_path = run_dir / STDOUT_NAME
    admitted_path = run_dir / ADMITTED_NAME

    audit_bytes = _read_required(audit_path)
    stdout_bytes = _read_required(stdout_path)
    # candidate.json 的字节仅用于哈希核对；是否需要读取在哈希一致检查时决定。
    candidate_bytes = _read_required(candidate_path)

    audit, err = parse_strict_json_object(audit_bytes)
    if err is not None:
        raise ConsumerError(EXIT_ERROR, "audit is not a strict JSON object: %s" % err)

    # 协议身份字段
    if audit.get("schema") != AUDIT_SCHEMA:
        raise ConsumerError(
            EXIT_ERROR, "audit schema mismatch: expected %r, got %r" % (AUDIT_SCHEMA, audit.get("schema"))
        )
    if audit.get("gate_name") != GATE_NAME:
        raise ConsumerError(
            EXIT_ERROR, "audit gate_name mismatch: expected %r, got %r" % (GATE_NAME, audit.get("gate_name"))
        )

    # 状态必须是 admitted
    if audit.get("status") != "admitted":
        raise ConsumerError(EXIT_REJECTED, "audit status is not admitted: %r" % audit.get("status"))

    # 退出码必须为整数 0（bool 不算整数）
    for key in ("gate_exit_code", "validator_exit_code"):
        value = audit.get(key)
        if type(value) is not int or value != 0:
            raise ConsumerError(
                EXIT_REJECTED, "audit %s must be integer 0, got %r" % (key, value)
            )

    # 发布意图与固定路径声明
    if audit.get("admitted_published") is not True:
        raise ConsumerError(EXIT_REJECTED, "audit admitted_published is not true")
    if _require_string(audit.get("admitted_config_path"), "admitted_config_path") != ADMITTED_NAME:
        raise ConsumerError(
            EXIT_REJECTED,
            "audit admitted_config_path must be %r, got %r"
            % (ADMITTED_NAME, audit.get("admitted_config_path")),
        )
    if _require_string(audit.get("validator_stdout_saved_to"), "validator_stdout_saved_to") != STDOUT_NAME:
        raise ConsumerError(
            EXIT_REJECTED,
            "audit validator_stdout_saved_to must be %r, got %r"
            % (STDOUT_NAME, audit.get("validator_stdout_saved_to")),
        )
    snapshot = audit.get("snapshot")
    if not isinstance(snapshot, dict) or _require_string(snapshot.get("path"), "snapshot.path") != SNAPSHOT_NAME:
        raise ConsumerError(
            EXIT_REJECTED,
            "audit snapshot.path must be %r, got %r"
            % (SNAPSHOT_NAME, snapshot.get("path") if isinstance(snapshot, dict) else snapshot),
        )

    # 快照 SHA256 必须与实际快照及 candidate.sha256 一致
    snapshot_sha = _require_string(snapshot.get("sha256"), "snapshot.sha256")
    actual_snapshot_sha = sha256_bytes(candidate_bytes)
    if snapshot_sha != actual_snapshot_sha:
        raise ConsumerError(EXIT_REJECTED, "snapshot sha256 does not match actual candidate.json")
    candidate = audit.get("candidate")
    if not isinstance(candidate, dict) or _require_string(candidate.get("sha256"), "candidate.sha256") != snapshot_sha:
        raise ConsumerError(EXIT_REJECTED, "candidate.sha256 does not match snapshot sha256")

    # 校验器与材料：unchanged=true 且 before/after 哈希一致（不重新读取外部原始资料）
    for key in ("validator", "fixture"):
        tool = audit.get(key)
        if not isinstance(tool, dict):
            raise ConsumerError(EXIT_REJECTED, "audit %s section missing" % key)
        if tool.get("unchanged") is not True:
            raise ConsumerError(EXIT_REJECTED, "audit %s.unchanged is not true" % key)
        before = tool.get("sha256_before")
        after = tool.get("sha256_after")
        if not isinstance(before, str) or before != after:
            raise ConsumerError(EXIT_REJECTED, "audit %s before/after hash mismatch" % key)

    # 审计只是发布意图：缺最终准入档一律拒绝
    if not admitted_path.is_file():
        raise ConsumerError(
            EXIT_REJECTED,
            "final %s missing; audit intent alone is not sufficient" % ADMITTED_NAME,
        )
    admitted_bytes = _read_required(admitted_path)

    # 准入档必须与保存的校验器 stdout 字节一致
    if admitted_bytes != stdout_bytes:
        raise ConsumerError(
            EXIT_REJECTED, "%s does not match saved validator stdout" % ADMITTED_NAME
        )

    # 准入档必须是严格 JSON 对象
    value, parse_err = parse_strict_json_object(admitted_bytes)
    if parse_err is not None:
        raise ConsumerError(
            EXIT_REJECTED, "%s is not a strict JSON object: %s" % (ADMITTED_NAME, parse_err)
        )

    return value, admitted_bytes


def read_admitted_config(run_dir) -> dict:
    """Read the checked configuration without mutating the run directory."""
    return _read_checked_config(run_dir)[0]


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog=CONSUMER_NAME,
        description=(
            "E06 配置最小只读消费者：只读 RUN_DIR 内固定文件名，一致性检查通过后"
            "在 stdout 输出准入 JSON。拒绝或协议问题退出非零且 stdout 为空。"
        ),
    )
    parser.add_argument("run_dir", help="闸门生成的运行目录（只读，不做任何修改）")
    return parser


def main(argv: Optional[list] = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        _, admitted_bytes = _read_checked_config(Path(args.run_dir))
    except ConsumerError as exc:
        print("%s: %s" % (CONSUMER_NAME, exc), file=sys.stderr)
        return exc.exit_code
    sys.stdout.buffer.write(admitted_bytes)
    sys.stdout.buffer.flush()
    return EXIT_OK


if __name__ == "__main__":
    sys.exit(main())
