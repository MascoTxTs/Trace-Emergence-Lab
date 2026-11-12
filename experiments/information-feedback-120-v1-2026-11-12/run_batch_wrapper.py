"""120 人 v1 批次的 wrapper：真實以 subprocess 執行 run_batch.py。

捕捉命令、cwd、真實退出碼與原始 stdout/stderr 位元組，寫 execution.json 與
batch.stdout.log / batch.stderr.log，並以與子程序相同的退出碼退出。
不把腳本預期返回碼當實際程序退出碼。
"""

import json
import subprocess
import sys
from pathlib import Path

BATCH_DIR = Path(__file__).resolve().parent
ROOT = BATCH_DIR.parent.parent
BATCH_SCRIPT = BATCH_DIR / "run_batch.py"
TIMEOUT_SECONDS = 3600


def main() -> int:
    command = [sys.executable, str(BATCH_SCRIPT)]
    proc = subprocess.run(command, cwd=str(ROOT), capture_output=True, timeout=TIMEOUT_SECONDS)
    (BATCH_DIR / "batch.stdout.log").write_bytes(proc.stdout)
    (BATCH_DIR / "batch.stderr.log").write_bytes(proc.stderr)
    execution = {
        "wrapper": "run_batch_wrapper.py",
        "command": command,
        "cwd": str(ROOT),
        "exit_code": proc.returncode,
        "timeout_seconds": TIMEOUT_SECONDS,
        "stdout_saved_to": "batch.stdout.log",
        "stderr_saved_to": "batch.stderr.log",
        "stdout_bytes": len(proc.stdout),
        "stderr_bytes": len(proc.stderr),
        "note": "exit_code is the actual subprocess return code of run_batch.py",
    }
    (BATCH_DIR / "execution.json").write_text(
        json.dumps(execution, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("BATCH_EXIT_CODE:", proc.returncode)
    return proc.returncode  # 同碼退出


if __name__ == "__main__":
    sys.exit(main())
