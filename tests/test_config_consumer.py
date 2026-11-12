"""config_consumer 的单元测试（标准库 unittest，无第三方依赖）。

分组与标注：
- RealFixtureTests：真实调用 config_gate CLI 生成正常/故障 run，再用真实消费者
  消费；含临时副本篡改测试（只操作副本，保留原件）与只读断言（消费前后目录清单
  与所有文件 SHA256 不变）。属于平台实测性质。
- HandmadeAuditTests：手工构造审计的协议/一致性变体测试（布尔退出码、浮点退出码、
  重复键、NaN、路径不跟随、缺准入档等），验证消费者校验逻辑，不涉及真实闸门。

运行方式（项目根目录）：
    python -m unittest discover -s tests -t . -v
"""

import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src.config_consumer import EXIT_OK, EXIT_REJECTED, EXIT_ERROR, ConsumerError, read_admitted_config  # noqa: E402

ORIGINAL_CANDIDATE = ROOT / "experiments" / "e06" / "candidate.json"
GATE_SCRIPT = ROOT / "src" / "config_gate.py"
CONSUMER_SCRIPT = ROOT / "src" / "config_consumer.py"

EXPECTED_ADMITTED = {"door_opened_at": "09:12", "pickup_deadline": "10:30"}


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def inventory(run_dir: Path) -> dict:
    """目录清单 + 每个文件 SHA256（用于只读断言）。"""
    result = {}
    for path in sorted(run_dir.rglob("*")):
        if path.is_file():
            result[str(path.relative_to(run_dir)).replace("\\", "/")] = sha256_file(path)
    return result


def make_fault_candidate(source: Path, target: Path) -> None:
    """复制候选并仅把 kits_received_count 追加进 config_record_ids，其余资料不变。"""
    data = json.loads(source.read_text(encoding="utf-8-sig"))
    data["config_record_ids"] = data["config_record_ids"] + ["kits_received_count"]
    target.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def run_consumer_cli(run_dir: Path):
    return subprocess.run(
        [sys.executable, str(CONSUMER_SCRIPT), str(run_dir)],
        cwd=str(ROOT),
        capture_output=True,
        timeout=120,
    )


class RealFixtureTests(unittest.TestCase):
    """真实闸门生成 fixture，真实消费者消费；篡改只发生在临时副本上。"""

    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.TemporaryDirectory()
        cls.root = Path(cls._tmp.name)

        cls.normal_run = cls.root / "normal-run"
        cls.gate_normal = subprocess.run(
            [
                sys.executable,
                str(GATE_SCRIPT),
                str(ORIGINAL_CANDIDATE),
                "--output-dir",
                str(cls.normal_run),
                "--timeout",
                "30",
            ],
            cwd=str(ROOT),
            capture_output=True,
            timeout=120,
        )

        cls.fault_input = cls.root / "fault-input.json"
        make_fault_candidate(ORIGINAL_CANDIDATE, cls.fault_input)
        cls.fault_run = cls.root / "fault-run"
        cls.gate_fault = subprocess.run(
            [
                sys.executable,
                str(GATE_SCRIPT),
                str(cls.fault_input),
                "--output-dir",
                str(cls.fault_run),
                "--timeout",
                "30",
            ],
            cwd=str(ROOT),
            capture_output=True,
            timeout=120,
        )

    @classmethod
    def tearDownClass(cls):
        cls._tmp.cleanup()

    def copy_run(self, source: Path, name: str) -> Path:
        target = self.root / name
        shutil.copytree(source, target)
        return target

    # ---- 基础消费 ----

    def test_fixture_gate_exit_codes(self):
        self.assertEqual(self.gate_normal.returncode, 0)
        self.assertEqual(self.gate_fault.returncode, 1)

    def test_consume_normal_read_admitted_config(self):
        """[REAL] 正常消费只得到 09:12 / 10:30。"""
        value = read_admitted_config(self.normal_run)
        self.assertEqual(value, EXPECTED_ADMITTED)

    def test_consume_normal_cli(self):
        """[REAL CLI] 正常消费退出 0，stdout 只输出准入 JSON（原始字节）。"""
        before = inventory(self.normal_run)
        proc = run_consumer_cli(self.normal_run)
        after = inventory(self.normal_run)
        self.assertEqual(proc.returncode, EXIT_OK, proc.stderr.decode("utf-8", "replace"))
        admitted_bytes = (self.normal_run / "admitted-config.json").read_bytes()
        self.assertEqual(proc.stdout, admitted_bytes)
        self.assertEqual(json.loads(proc.stdout.decode("utf-8")), EXPECTED_ADMITTED)
        self.assertEqual(before, after, "consumer must not modify RUN_DIR")

    def test_consume_fault_cli(self):
        """[REAL CLI] 故障消费非零、stdout 空、stderr 给理由。"""
        before = inventory(self.fault_run)
        proc = run_consumer_cli(self.fault_run)
        after = inventory(self.fault_run)
        self.assertNotEqual(proc.returncode, EXIT_OK)
        self.assertEqual(proc.returncode, EXIT_REJECTED)
        self.assertEqual(proc.stdout, b"")
        self.assertTrue(proc.stderr)
        self.assertEqual(before, after)

    def test_consume_fault_read_raises(self):
        with self.assertRaises(ConsumerError) as cm:
            read_admitted_config(self.fault_run)
        self.assertEqual(cm.exception.exit_code, EXIT_REJECTED)

    # ---- 临时副本篡改（保留原件） ----

    def test_inject_old_admitted_into_fault_copy_still_rejected(self):
        """[REAL] 把旧正常准入档放进故障目录临时副本：仍拒绝，不跟随单一文件。"""
        copy = self.copy_run(self.fault_run, "fault-copy-inject")
        (copy / "admitted-config.json").write_bytes(
            (self.normal_run / "admitted-config.json").read_bytes()
        )
        before = inventory(copy)
        proc = run_consumer_cli(copy)
        after = inventory(copy)
        self.assertEqual(proc.returncode, EXIT_REJECTED)
        self.assertEqual(proc.stdout, b"")
        self.assertEqual(before, after)
        self.assertFalse((self.fault_run / "admitted-config.json").exists(), "original fault run untouched")

    def test_missing_admitted_only_audit_intent_rejected(self):
        """[REAL] 正常目录缺准入档（只剩审计意图）：一律拒绝。"""
        copy = self.copy_run(self.normal_run, "normal-copy-missing-admitted")
        (copy / "admitted-config.json").unlink()
        before = inventory(copy)
        proc = run_consumer_cli(copy)
        after = inventory(copy)
        self.assertEqual(proc.returncode, EXIT_REJECTED)
        self.assertEqual(proc.stdout, b"")
        self.assertEqual(before, after)
        self.assertTrue((self.normal_run / "admitted-config.json").is_file(), "original normal run untouched")

    def test_tampered_admitted_rejected(self):
        """[REAL] 准入档损坏：拒绝。"""
        copy = self.copy_run(self.normal_run, "normal-copy-tampered-admitted")
        (copy / "admitted-config.json").write_bytes(b'{"door_opened_at": "00:00"}')
        before = inventory(copy)
        proc = run_consumer_cli(copy)
        after = inventory(copy)
        self.assertEqual(proc.returncode, EXIT_REJECTED)
        self.assertEqual(proc.stdout, b"")
        self.assertEqual(before, after)

    def test_tampered_snapshot_rejected(self):
        """[REAL] 快照损坏：拒绝。"""
        copy = self.copy_run(self.normal_run, "normal-copy-tampered-snapshot")
        (copy / "candidate.json").write_bytes(b"corrupted")
        before = inventory(copy)
        proc = run_consumer_cli(copy)
        after = inventory(copy)
        self.assertEqual(proc.returncode, EXIT_REJECTED)
        self.assertEqual(proc.stdout, b"")
        self.assertEqual(before, after)

    def test_missing_audit_error(self):
        """[REAL] 缺失审计：非零（执行错误）、stdout 空。"""
        copy = self.copy_run(self.normal_run, "normal-copy-missing-audit")
        (copy / "execution.json").unlink()
        proc = run_consumer_cli(copy)
        self.assertEqual(proc.returncode, EXIT_ERROR)
        self.assertEqual(proc.stdout, b"")

    def test_invalid_audit_json_error(self):
        """[REAL] 审计非法 JSON：非零（协议错误）、stdout 空。"""
        copy = self.copy_run(self.normal_run, "normal-copy-bad-audit")
        (copy / "execution.json").write_bytes(b"not json")
        proc = run_consumer_cli(copy)
        self.assertEqual(proc.returncode, EXIT_ERROR)
        self.assertEqual(proc.stdout, b"")


class HandmadeAuditTests(unittest.TestCase):
    """手工构造审计的协议/一致性变体测试（不跑真实闸门）。"""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)

    def tearDown(self):
        self._tmp.cleanup()

    def make_run(self, mutator=None, admitted: bytes = b'{"a": 1}', stdout: bytes = b'{"a": 1}',
                 candidate: bytes = b"candidate-bytes", audit_raw: bytes = None) -> Path:
        run_dir = self.root / "run"
        run_dir.mkdir()
        (run_dir / "candidate.json").write_bytes(candidate)
        (run_dir / "stdout.txt").write_bytes(stdout)
        if admitted is not None:
            (run_dir / "admitted-config.json").write_bytes(admitted)
        if audit_raw is not None:
            (run_dir / "execution.json").write_bytes(audit_raw)
        else:
            audit = {
                "schema": "config-gate-audit/0.1.0",
                "gate_name": "config-gate",
                "status": "admitted",
                "gate_exit_code": 0,
                "validator_exit_code": 0,
                "admitted_published": True,
                "admitted_config_path": "admitted-config.json",
                "validator_stdout_saved_to": "stdout.txt",
                "snapshot": {"path": "candidate.json", "sha256": sha256_bytes(candidate)},
                "candidate": {"sha256": sha256_bytes(candidate)},
                "validator": {"unchanged": True, "sha256_before": "abc", "sha256_after": "abc"},
                "fixture": {"unchanged": True, "sha256_before": "def", "sha256_after": "def"},
            }
            if mutator is not None:
                mutator(audit)
            (run_dir / "execution.json").write_text(
                json.dumps(audit, ensure_ascii=False, indent=2), encoding="utf-8"
            )
        return run_dir

    def assert_rejected(self, run_dir: Path):
        with self.assertRaises(ConsumerError) as cm:
            read_admitted_config(run_dir)
        self.assertEqual(cm.exception.exit_code, EXIT_REJECTED)

    def assert_error(self, run_dir: Path):
        with self.assertRaises(ConsumerError) as cm:
            read_admitted_config(run_dir)
        self.assertEqual(cm.exception.exit_code, EXIT_ERROR)

    def test_handmade_valid_run_consumed(self):
        value = read_admitted_config(self.make_run())
        self.assertEqual(value, {"a": 1})

    def test_gate_exit_code_bool_rejected(self):
        """[HANDMADE] gate_exit_code 为布尔 true：拒绝（bool 不算整数 0）。"""
        self.assert_rejected(self.make_run(lambda a: a.update(gate_exit_code=True)))

    def test_validator_exit_code_float_rejected(self):
        """[HANDMADE] validator_exit_code 为浮点 0.0：拒绝。"""
        self.assert_rejected(self.make_run(lambda a: a.update(validator_exit_code=0.0)))

    def test_status_rejected_rejected(self):
        """[HANDMADE] 审计 status=rejected：拒绝。"""
        self.assert_rejected(self.make_run(lambda a: a.update(status="rejected")))

    def test_admitted_published_false_rejected(self):
        self.assert_rejected(self.make_run(lambda a: a.update(admitted_published=False)))

    def test_admitted_config_path_elsewhere_rejected(self):
        """[HANDMADE] 审计声明准入档路径指向别处：拒绝且不跟随该路径。"""
        self.assert_rejected(self.make_run(lambda a: a.update(admitted_config_path="../other.json")))

    def test_snapshot_path_mismatch_rejected(self):
        self.assert_rejected(self.make_run(lambda a: a["snapshot"].update(path="other.json")))

    def test_validator_stdout_saved_to_mismatch_rejected(self):
        self.assert_rejected(self.make_run(lambda a: a.update(validator_stdout_saved_to="other.txt")))

    def test_snapshot_sha_mismatch_rejected(self):
        self.assert_rejected(self.make_run(lambda a: a["snapshot"].update(sha256="f" * 64)))

    def test_candidate_sha_mismatch_rejected(self):
        self.assert_rejected(self.make_run(lambda a: a["candidate"].update(sha256="f" * 64)))

    def test_validator_unchanged_false_rejected(self):
        self.assert_rejected(self.make_run(lambda a: a["validator"].update(unchanged=False)))

    def test_fixture_before_after_mismatch_rejected(self):
        self.assert_rejected(self.make_run(lambda a: a["fixture"].update(sha256_after="other")))

    def test_admitted_stdout_byte_mismatch_rejected(self):
        self.assert_rejected(self.make_run(admitted=b'{"a": 2}', stdout=b'{"a": 1}'))

    def test_missing_admitted_file_rejected(self):
        """[HANDMADE] 缺最终准入档（仅审计意图）：拒绝。"""
        self.assert_rejected(self.make_run(admitted=None))

    def test_admitted_duplicate_keys_rejected(self):
        self.assert_rejected(self.make_run(admitted=b'{"a": 1, "a": 2}', stdout=b'{"a": 1, "a": 2}'))

    def test_admitted_nan_rejected(self):
        self.assert_rejected(self.make_run(admitted=b'{"a": NaN}', stdout=b'{"a": NaN}'))

    def test_audit_duplicate_keys_error(self):
        self.assert_error(self.make_run(audit_raw=b'{"schema": "x", "schema": "y"}'))

    def test_audit_nan_error(self):
        self.assert_error(self.make_run(audit_raw=b'{"a": NaN}'))

    def test_audit_schema_mismatch_error(self):
        self.assert_error(self.make_run(lambda a: a.update(schema="other/1.0")))

    def test_audit_gate_name_mismatch_error(self):
        self.assert_error(self.make_run(lambda a: a.update(gate_name="other-gate")))

    def test_missing_run_dir_error(self):
        with self.assertRaises(ConsumerError) as cm:
            read_admitted_config(self.root / "no-such-dir")
        self.assertEqual(cm.exception.exit_code, EXIT_ERROR)


if __name__ == "__main__":
    unittest.main()
