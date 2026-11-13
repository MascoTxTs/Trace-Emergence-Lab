# config-consumer：E06 配置最小只读消费者

版本 **0.1.1**，2026-11-12 已跑通。我讓 DeepWorks 建構初版並實際執行；經獨立複核修正後，最後版本由 DeepWorks 再次實測。下方初版 52 項測試保留為歷史，最新為 **53 項全部通過**。

[最終平台驗收](../experiments/consumer-final-2026-11-12/manifest.json) · [獨立複核及失敗／修正紀錄](../reports/consumer-review-2026-11-12/review.json)

## 产品边界

`src/config_consumer.py` 只做一件事：验证一份由 `config_gate` 生成的运行目录
（RUN_DIR）内部自洽，然后把准入 JSON 交给下游。它**只读**：

- 只读取 RUN_DIR 内四个固定文件名：`execution.json`、`candidate.json`、`stdout.txt`、
  `admitted-config.json`。不跟随审计里指向的任意文件路径，不 fallback 到其他目录。
- 不执行校验器/模型/模拟，不写入或修改 RUN_DIR 任何内容，无任何第三方依赖。
- 只做本次产物的**一致性检查**：审计声明、候选快照、保存的校验器 stdout 与最终
  准入档彼此印证。不重新读取审计里指向的外部原始资料，不宣称防伪签名或现实有效性。
- 审计只是发布意图：**缺最终准入档一律拒绝**，绝不单凭审计放行。

## 如何执行

```
python src/config_consumer.py RUN_DIR
```

可编程调用：

```python
from src.config_consumer import read_admitted_config  # -> dict
value = read_admitted_config(run_dir)                 # 失败抛 ConsumerError
```

### 退出码

| 退出码 | 含义 |
|---|---|
| 0 | 消费成功：一致性检查全部通过，stdout 只输出准入 JSON（准入档原始字节）。 |
| 1 | 拒绝：审计显示非 admitted、缺最终准入档、或 RUN_DIR 内容与审计声明不一致（哈希、字节、字段值不符）。拒绝配置不能进入下游。 |
| 2 | 执行/协议错误：RUN_DIR 不存在、必需文件缺失、审计不是严格 JSON（重复键、NaN/Infinity/溢位、非法 UTF-8）、审计 schema 或 gate_name 不符。 |

失败时 stdout 一定为空，stderr 给出理由。

### 一致性核对清单

- 审计与准入档均用严格 JSON 解析（复用闸门的 `parse_strict_json_object`：拒绝重复键、
  NaN/Infinity/溢位、非法 UTF-8）。
- 协议身份：`schema=config-gate-audit/0.1.0`、`gate_name=config-gate`。
- 状态：`status=admitted`；`gate_exit_code` 与 `validator_exit_code` 必须是整数 0
  （布尔不算整数）；`admitted_published=true`。
- 固定路径声明：`admitted_config_path=admitted-config.json`、
  `snapshot.path=candidate.json`、`validator_stdout_saved_to=stdout.txt`。
- 快照：`snapshot.sha256` 与实际 `candidate.json` 及 `candidate.sha256` 三者一致。
- 工具：`validator` 与 `fixture` 的 `unchanged=true` 且 `sha256_before == sha256_after`。
- 准入档：存在、与保存的 `stdout.txt` 字节完全一致、且为严格 JSON 对象。

## 初版實測（0.1.0，保留歷史）

- unittest：`python -m unittest discover -s tests -t . -v` 共 52 个用例全部通过
  （真实闸门/消费者 fixture 测试、临时副本篡改测试、手工审计协议测试、闸门与
  回归测试）。
- 真实端到端（验收脚本 [run_consumer_check.py](../experiments/consumer-validation-2026-11-12/run_consumer_check.py)，
  12 项真实断言全部通过）：
  - 闸门正常输入退出 0 → 消费者消费退出 0，stdout 仅 `{"door_opened_at":"09:12","pickup_deadline":"10:30"}`。
  - 闸门故障输入退出 1 → 消费者消费退出 1，stdout 空、stderr 给理由。
  - 消费前后两个 RUN_DIR 的文件清单与所有文件 SHA256 逐项一致（只读证据）。
- 篡改只发生在临时副本上（注入旧准入档、缺准入档、损坏准入档/快照、缺失/非法
  审计）全部被拒绝；原件与旧验收产物未动。
- 记录与原始字节保存在 `experiments/consumer-validation-2026-11-12/`
  （`manifest.json` 含实际命令、退出码、来源码哈希、消费前后清单/哈希与断言明细）。

## 最後版本與核對

- 最終平台實測：53 個測試通過，12 項端到端斷言通過。正常閘門 0 → 正常消費 0；故障閘門 1 → 消費 1、stdout 空；兩份 RUN_DIR 消費前後檔案清單與 SHA256 一致。
- 0.1.1 修正：CLI 不再驗證後重新讀准入檔，而是輸出同一次讀取且已檢查的位元組。候選快照也用已讀取的位元組計算雜湊。新增回歸先重現一項失敗，修正後通過；原始失敗已保留。
- 獨立 CLI 複核：正常、拒絕、拒絕目錄混入舊准入檔、僅審計無最終檔、快照損壞五個案例符合預期，且讀取未改變檔案或目錄。
- 這是准入後的只讀交接，沒有執行任何社會模擬，不把多份自洽檔案當成防偽簽章。

輸入→處理→輸出：將被拒絕的運行目錄交給消費者 → 檢查審計狀態即拒絕 → 非零退出且 stdout 空，即使放入舊的正常准入檔也不接受。
