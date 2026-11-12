"""运行 unittest discovery 并以字节保存命令/退出码/stdout/stderr 到验收目录。

产物：
  unittest.stdout.log    stdout 原始字节
  unittest.stderr.log    stderr 原始字节
  unittest.command.json  命令、cwd、实测退出码、Python 版本

退出码 = unittest 的实测退出码（真实传递，不固定返回 0）。
"""

import json
import subprocess
import sys
from pathlib import Path

ACCEPT = Path(__file__).resolve().parent
ROOT = ACCEPT.parent.parent

COMMAND = [sys.executable, "-m", "unittest", "discover", "-s", "tests", "-t", ".", "-v"]


def main() -> int:
    proc = subprocess.run(COMMAND, cwd=str(ROOT), capture_output=True, timeout=600)
    (ACCEPT / "unittest.stdout.log").write_bytes(proc.stdout)
    (ACCEPT / "unittest.stderr.log").write_bytes(proc.stderr)
    record = {
        "command": COMMAND,
        "cwd": str(ROOT),
        "exit_code": proc.returncode,
        "python_executable": sys.executable,
        "python_version": sys.version,
        "stdout_saved_to": "unittest.stdout.log",
        "stderr_saved_to": "unittest.stderr.log",
    }
    (ACCEPT / "unittest.command.json").write_text(
        json.dumps(record, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print("UNITTEST_EXIT_CODE:", proc.returncode)
    print("UNITTEST_STDOUT_BYTES:", len(proc.stdout))
    print("UNITTEST_STDERR_BYTES:", len(proc.stderr))
    return proc.returncode


if __name__ == "__main__":
    sys.exit(main())
