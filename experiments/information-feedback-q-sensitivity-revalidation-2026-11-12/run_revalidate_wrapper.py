"""q 敏感性復驗批次 wrapper：真實以 subprocess 執行 revalidate.py。

保存 execution.json（command/cwd/實際 exit_code/輸出日誌），並以與子程序相同的
退出碼退出。復驗沒有新模型運行；只讀復驗退出碼以實測為準。
"""

import json
import subprocess
import sys
from pathlib import Path

BATCH_DIR = Path(__file__).resolve().parent
ROOT = BATCH_DIR.parent.parent
REVALIDATE_SCRIPT = BATCH_DIR / "revalidate.py"
TIMEOUT_SECONDS = 1800


def main() -> int:
    command = [sys.executable, str(REVALIDATE_SCRIPT)]
    proc = subprocess.run(command, cwd=str(ROOT), capture_output=True, timeout=TIMEOUT_SECONDS)
    (BATCH_DIR / "revalidate.stdout.log").write_bytes(proc.stdout)
    (BATCH_DIR / "revalidate.stderr.log").write_bytes(proc.stderr)
    execution = {
        "wrapper": "run_revalidate_wrapper.py",
        "command": command,
        "cwd": str(ROOT),
        "exit_code": proc.returncode,
        "timeout_seconds": TIMEOUT_SECONDS,
        "stdout_saved_to": "revalidate.stdout.log",
        "stderr_saved_to": "revalidate.stderr.log",
        "stdout_bytes": len(proc.stdout),
        "stderr_bytes": len(proc.stderr),
        "note": "exit_code is the actual subprocess return code of revalidate.py; no model runs in revalidation",
    }
    (BATCH_DIR / "execution.json").write_text(
        json.dumps(execution, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("REVALIDATE_EXIT_CODE:", proc.returncode)
    return proc.returncode


if __name__ == "__main__":
    sys.exit(main())
