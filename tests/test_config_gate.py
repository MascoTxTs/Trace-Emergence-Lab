"""config_gate 的单元测试（标准库 unittest，无第三方依赖）。

测试分为两组，明确分开记录：
- RealCliTests：真实调用 CLI 子进程与真实 E06 校验器（平台实测性质的测试）。
- MockedErrorPathTests：用 unittest.mock 替换 src.config_gate.subprocess.run 模拟
  错误路径（超时、无法启动、崩溃退出、非法 JSON 等）。mock 测试只验证闸门的
  错误控制逻辑，不视为平台实测。

运行方式（项目根目录）：
    python -m unittest discover -s tests -t . -v
"""

import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import src.config_gate as gate  # noqa: E402

ORIGINAL_CANDIDATE = ROOT / "experiments" / "e06" / "candidate.json"
VALIDATOR = ROOT / "experiments" / "e06" / "validate_candidate.py"
FIXTURE = ROOT / "data" / "synthetic-evidence-e06.md"
ORIGINALS = [ORIGINAL_CANDIDATE, VALIDATOR, FIXTURE]

EXPECTED_ADMITTED = {"door_opened_at": "09:12", "pickup_deadline": "10:30"}


def hash_file(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def read_audit(output_dir: Path) -> dict:
    return json.loads((output_dir / "execution.json").read_text(encoding="utf-8"))


def make_fault_candidate(source: Path, target: Path) -> None:
    """复制候选并仅把 kits_received_count 追加进 config_record_ids，其余资料不变。"""
    data = json.loads(source.read_text(encoding="utf-8-sig"))
    data["config_record_ids"] = data["config_record_ids"] + ["kits_received_count"]
    target.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


class RealCliTests(unittest.TestCase):
    """真实 CLI 测试：subprocess 调用真实 config_gate 与真实 E06 校验器。"""

    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.TemporaryDirectory()
        cls.root = Path(cls._tmp.name)
        cls.python = sys.executable
        cls.hashes_before = {p: hash_file(p) for p in ORIGINALS}

    @classmethod
    def tearDownClass(cls):
        cls._tmp.cleanup()

    def tearDown(self):
        # 每次真实运行后复核三个原件未被修改。
        for path in ORIGINALS:
            self.assertEqual(
                self.hashes_before[path],
                hash_file(path),
                "original changed during real CLI test: %s" % path,
            )

    def run_cli(self, candidate: Path, output_dir: Path, timeout: str = "30"):
        return subprocess.run(
            [
                self.python,
                str(ROOT / "src" / "config_gate.py"),
                str(candidate),
                "--output-dir",
                str(output_dir),
                "--timeout",
                timeout,
            ],
            cwd=str(ROOT),
            capture_output=True,
            timeout=120,
        )

    def test_real_cli_admits_original_candidate(self):
        """[REAL CLI] 正常输入只放行 door_opened_at=09:12 与 pickup_deadline=10:30。"""
        out = self.root / "run-admit"
        proc = self.run_cli(ORIGINAL_CANDIDATE, out)
        self.assertEqual(proc.returncode, 0, "stderr: %s" % proc.stderr.decode("utf-8", "replace"))

        admitted_path = out / "admitted-config.json"
        self.assertTrue(admitted_path.is_file(), "admitted-config.json missing")
        self.assertEqual(admitted_path.read_bytes(), proc.stdout, "CLI stdout must equal admitted bytes")
        self.assertEqual((out / "stdout.txt").read_bytes(), proc.stdout)
        self.assertEqual((out / "stderr.txt").read_bytes(), proc.stderr)
        self.assertEqual(json.loads(admitted_path.read_text(encoding="utf-8")), EXPECTED_ADMITTED)
        self.assertFalse((out / "admitted-config.json.tmp").exists(), "tmp file must be gone")

        audit = read_audit(out)
        self.assertEqual(audit["validator_exit_code"], 0)
        self.assertEqual(audit["gate_exit_code"], 0)
        self.assertEqual(audit["status"], "admitted")
        self.assertTrue(audit["admitted_published"])
        self.assertEqual(audit["snapshot"]["sha256"], audit["candidate"]["sha256"])
        self.assertTrue(audit["validator"]["unchanged"])
        self.assertTrue(audit["fixture"]["unchanged"])
        self.assertEqual(audit["shell"], False)

        # 字节快照与原候选一致。
        self.assertEqual((out / "candidate.json").read_bytes(), ORIGINAL_CANDIDATE.read_bytes())

    def test_real_cli_rejects_unknown_id_in_admit_list(self):
        """[REAL CLI] 把 UNKNOWN 物资数 ID 加进准入列表：退出 1、stdout 空、无准入档。"""
        fault = self.root / "fault-candidate.json"
        make_fault_candidate(ORIGINAL_CANDIDATE, fault)
        out = self.root / "run-fault"
        proc = self.run_cli(fault, out)
        self.assertEqual(proc.returncode, 1)
        self.assertEqual(proc.stdout, b"", "failing CLI stdout must be empty")
        self.assertFalse((out / "admitted-config.json").exists())
        self.assertEqual((out / "stdout.txt").read_bytes(), b"")
        self.assertIn(b"REJECTED", (out / "stderr.txt").read_bytes())

        audit = read_audit(out)
        self.assertEqual(audit["validator_exit_code"], 1)
        self.assertEqual(audit["gate_exit_code"], 1)
        self.assertEqual(audit["status"], "rejected")
        self.assertFalse(audit["admitted_published"])

    def test_existing_output_dir_is_preserved_and_exit2(self):
        """[REAL CLI] 输出目录已存在：退出 2、stdout 空、旧内容原样保留。"""
        out = self.root / "run-existing"
        out.mkdir()
        sentinel = out / "old-config.json"
        sentinel.write_text('{"old": true}', encoding="utf-8")
        proc = self.run_cli(ORIGINAL_CANDIDATE, out)
        self.assertEqual(proc.returncode, 2)
        self.assertEqual(proc.stdout, b"")
        self.assertEqual(sentinel.read_text(encoding="utf-8"), '{"old": true}')
        self.assertFalse((out / "admitted-config.json").exists())
        self.assertFalse((out / "execution.json").exists())
        self.assertFalse((out / "candidate.json").exists(), "must not write anything into existing dir")

    def test_missing_candidate_exit2(self):
        """[REAL CLI] 候选缺失：退出 2、stdout 空、不创建输出目录。"""
        out = self.root / "run-missing"
        proc = self.run_cli(self.root / "no-such-candidate.json", out)
        self.assertEqual(proc.returncode, 2)
        self.assertEqual(proc.stdout, b"")
        self.assertFalse(out.exists())


class MockedErrorPathTests(unittest.TestCase):
    """mock 错误路径测试：patch subprocess.run，与真实工具验证分开记录。"""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.candidate = self.root / "candidate.json"
        self.candidate.write_text(
            '{"schema":"x","records":[],"config_record_ids":[],"review_record_ids":[]}',
            encoding="utf-8",
        )

    def tearDown(self):
        self._tmp.cleanup()

    @staticmethod
    def fake_proc(returncode: int, stdout: bytes = b"", stderr: bytes = b""):
        proc = mock.Mock()
        proc.returncode = returncode
        proc.stdout = stdout
        proc.stderr = stderr
        return proc

    def run_mocked(self, output_dir: Path, timeout: int = 30, **run_kwargs):
        with mock.patch("src.config_gate.subprocess.run", **run_kwargs):
            return gate.run_gate(self.candidate, output_dir, timeout)

    def test_mock_validator_timeout_exit2_and_null_exit_code(self):
        """[MOCK] 子进程超时：退出 2、validator_exit_code 为 null、无准入档。"""
        out = self.root / "out-timeout"
        error = subprocess.TimeoutExpired(cmd=["python", "x"], timeout=30)
        code = self.run_mocked(out, 30, side_effect=error)
        self.assertEqual(code, 2)
        audit = read_audit(out)
        self.assertIsNone(audit["validator_exit_code"])
        self.assertTrue(audit["timeout_expired"])
        self.assertEqual(audit["status"], "gate_error")
        self.assertFalse((out / "admitted-config.json").exists())

    def test_mock_validator_cannot_start_exit2(self):
        """[MOCK] 校验器无法启动（OSError）：退出 2。"""
        out = self.root / "out-nostart"
        code = self.run_mocked(out, 30, side_effect=OSError("cannot start"))
        self.assertEqual(code, 2)
        audit = read_audit(out)
        self.assertIsNone(audit["validator_exit_code"])
        self.assertIn("could not be started", audit["reason"])
        self.assertFalse((out / "admitted-config.json").exists())

    def test_mock_validator_unexpected_exit_code_exit2(self):
        """[MOCK] 校验器崩溃/意外退出（如 3）：退出 2。"""
        out = self.root / "out-unexpected"
        code = self.run_mocked(out, 30, return_value=self.fake_proc(3))
        self.assertEqual(code, 2)
        audit = read_audit(out)
        self.assertEqual(audit["validator_exit_code"], 3)
        self.assertIn("unexpected code", audit["reason"])
        self.assertFalse((out / "admitted-config.json").exists())

    def test_mock_zero_but_invalid_json_exit2(self):
        """[MOCK] 校验器返回 0 但 stdout 不是 JSON：输出协议错误，退出 2。"""
        out = self.root / "out-badjson"
        code = self.run_mocked(out, 30, return_value=self.fake_proc(0, stdout=b"not json"))
        self.assertEqual(code, 2)
        audit = read_audit(out)
        self.assertEqual(audit["validator_exit_code"], 0)
        self.assertEqual(audit["status"], "gate_error")
        self.assertIn("strict JSON", audit["reason"])
        self.assertFalse((out / "admitted-config.json").exists())
        self.assertEqual((out / "stdout.txt").read_bytes(), b"not json")

    def test_mock_zero_but_duplicate_keys_exit2(self):
        """[MOCK] 返回 0 但 stdout 含重复键：退出 2。"""
        out = self.root / "out-dup"
        code = self.run_mocked(out, 30, return_value=self.fake_proc(0, stdout=b'{"a": 1, "a": 2}'))
        self.assertEqual(code, 2)
        self.assertIn("duplicate", read_audit(out)["reason"])
        self.assertFalse((out / "admitted-config.json").exists())

    def test_mock_zero_but_nan_exit2(self):
        """[MOCK] 返回 0 但 stdout 含 NaN：退出 2。"""
        out = self.root / "out-nan"
        code = self.run_mocked(out, 30, return_value=self.fake_proc(0, stdout=b'{"a": NaN}'))
        self.assertEqual(code, 2)
        self.assertIn("NaN", read_audit(out)["reason"])
        self.assertFalse((out / "admitted-config.json").exists())

    def test_mock_zero_but_non_object_exit2(self):
        """[MOCK] 返回 0 但 stdout 顶层不是对象：退出 2。"""
        out = self.root / "out-array"
        code = self.run_mocked(out, 30, return_value=self.fake_proc(0, stdout=b'[1, 2]'))
        self.assertEqual(code, 2)
        self.assertIn("not an object", read_audit(out)["reason"])
        self.assertFalse((out / "admitted-config.json").exists())

    def test_mock_zero_but_invalid_utf8_exit2(self):
        """[MOCK] 返回 0 但 stdout 是非法 UTF-8 字节：退出 2。"""
        out = self.root / "out-badutf8"
        code = self.run_mocked(out, 30, return_value=self.fake_proc(0, stdout=b'\xff\xfe{"a": 1}'))
        self.assertEqual(code, 2)
        self.assertIn("UTF-8", read_audit(out)["reason"])
        self.assertFalse((out / "admitted-config.json").exists())

    def test_mock_crlf_bytes_preserved_admit(self):
        """[MOCK] 原始 CRLF 字节保存：准入档与 stdout.txt 与校验器 stdout 完全一致。"""
        payload = b'{"door_opened_at": "09:12", "pickup_deadline": "10:30"}\r\n'
        out = self.root / "out-crlf"
        code = self.run_mocked(out, 30, return_value=self.fake_proc(0, stdout=payload))
        self.assertEqual(code, 0)
        self.assertEqual((out / "admitted-config.json").read_bytes(), payload)
        self.assertEqual((out / "stdout.txt").read_bytes(), payload)
        self.assertEqual((out / "stderr.txt").read_bytes(), b"")
        audit = read_audit(out)
        self.assertEqual(audit["status"], "admitted")
        self.assertTrue(audit["admitted_published"])

    def test_mock_rejected_exit1(self):
        """[MOCK] 校验器退出 1：闸门返回 1、无准入档、审计状态 rejected。"""
        out = self.root / "out-rejected"
        code = self.run_mocked(
            out, 30, return_value=self.fake_proc(1, stdout=b"", stderr=b"REJECTED: x\r\n")
        )
        self.assertEqual(code, 1)
        audit = read_audit(out)
        self.assertEqual(audit["validator_exit_code"], 1)
        self.assertEqual(audit["status"], "rejected")
        self.assertFalse((out / "admitted-config.json").exists())
        self.assertEqual((out / "stderr.txt").read_bytes(), b"REJECTED: x\r\n")

    def test_invalid_timeout_value_exit2(self):
        """[MOCK-无关] 非正 timeout 直接退出 2，不创建输出目录。"""
        out = self.root / "out-badtimeout"
        self.assertEqual(gate.run_gate(self.candidate, out, 0), 2)
        self.assertEqual(gate.run_gate(self.candidate, out, -5), 2)
        self.assertFalse(out.exists())


if __name__ == "__main__":
    unittest.main()
