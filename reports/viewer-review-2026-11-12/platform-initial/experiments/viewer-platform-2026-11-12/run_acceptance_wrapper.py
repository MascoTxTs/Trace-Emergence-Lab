"""viewer-platform 驗收 wrapper：真實以 subprocess 執行 run_acceptance.py。

保存 execution.json（command/cwd/實際 exit_code/輸出日誌），並以與子程序相同的
退出碼退出。退出碼是實際 subprocess return code，不是固定 0。
"""

import json
import subprocess
import sys
from pathlib import Path

BATCH_DIR = Path(__file__).resolve().parent
ROOT = BATCH_DIR.parent.parent
ACCEPTANCE_SCRIPT = BATCH_DIR / "run_acceptance.py"
TIMEOUT_SECONDS = 2400


def main() -> int:
    command = [sys.executable, str(ACCEPTANCE_SCRIPT)]
    proc = subprocess.run(command, cwd=str(ROOT), capture_output=True, timeout=TIMEOUT_SECONDS)
    (BATCH_DIR / "acceptance.stdout.log").write_bytes(proc.stdout)
    (BATCH_DIR / "acceptance.stderr.log").write_bytes(proc.stderr)
    execution = {
        "wrapper": "run_acceptance_wrapper.py",
        "command": command,
        "cwd": str(ROOT),
        "exit_code": proc.returncode,
        "timeout_seconds": TIMEOUT_SECONDS,
        "stdout_saved_to": "acceptance.stdout.log",
        "stderr_saved_to": "acceptance.stderr.log",
        "stdout_bytes": len(proc.stdout),
        "stderr_bytes": len(proc.stderr),
        "note": "exit_code is the actual subprocess return code of run_acceptance.py",
    }
    (BATCH_DIR / "execution.json").write_text(
        json.dumps(execution, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("ACCEPTANCE_EXIT_CODE:", proc.returncode)
    return proc.returncode


if __name__ == "__main__":
    sys.exit(main())
