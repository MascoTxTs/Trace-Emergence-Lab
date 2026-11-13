# config-gate：E06 配置准入闸门

後續交接已完成：[只讀消費者 0.1.1](config-consumer.md) 接收准入運行目錄並拒絕不一致或未准入產物。下方是閘門本身的先前驗收紀錄。


會話收尾補充：我說明當時電腦已關機，因此畫面出現逾時不足以歸因為 DeepWorks 缺陷。保留當時介面觀察，但原因以這項關機背景修正；工具已落盤的 20 項測試與正常／故障 CLI 實測結果不受這項歸因更正影響。


版本 **0.1.1**（2026-11-12），已跑通。我讓 DeepWorks 建構初版與實際執行，Codex 獨立審查後修正三項邊界問題，再由 DeepWorks 復驗最後版本。未改 E06 證據判據、原件或歷史探針。

最新結果：[DeepWorks 最終實測](../experiments/config-gate-final-2026-11-12/manifest.json) · [Codex 獨立複核](../reports/config-gate-review-2026-11-12/review.json)。20 個測試全部通過；正常 CLI 返回 0、故障返回 1，執行錯誤路徑測試返回 2。

## 这是什么

`src/config_gate.py` 同时提供可 import 的库函数与 CLI 命令行。它复用的是「准入判定与
错误控制」这一层：排他输出目录、候选字节快照、真实 subprocess 调用校验器、严格 JSON
准入判定、原始字节保存、审计记录与同目录暂存文件原子发布。

配置语义校验仍然完全由既有 E06 专用校验器 `experiments/e06/validate_candidate.py` 完成，
我没有复制或改写任何校验逻辑。本闸门不宣称通用证据语义验证。

## 启动方式

```
python src/config_gate.py CANDIDATE --output-dir NEW_RUN_DIR --timeout 30
```

- `CANDIDATE`：一份候选配置文件的真实路径（每次只处理一份）。
- `--output-dir`：全新且排他的运行目录；已存在则立即退出 2。
- `--timeout`：校验器超时秒数，正整数，默认 30。

依赖：Python 3.12（沿用本机既有解释器）+ 标准库，无任何第三方包。

可编程调用：`from src.config_gate import run_gate`，然后
`run_gate(candidate_path, output_dir, timeout_seconds) -> int`（只返回退出码，不向 stdout
写内容；CLI 层负责在返回 0 时把准入档原始字节写到 stdout）。

## 退出码

| 退出码 | 含义 |
|---|---|
| 0 | 准入：校验器退出 0 且 stdout 是严格有效 JSON 对象（拒绝重复键、NaN/Infinity、非对象、非法 UTF-8）；准入档已原子发布。CLI 的 stdout 与 `admitted-config.json` 均为校验器原始 stdout 字节。 |
| 1 | 拒绝：校验器退出 1（其 stderr 含 `REJECTED`）。不发布准入档，CLI stdout 为空，不修补候选。 |
| 2 | 闸门执行错误：超时、校验器无法启动、其他非零退出、输出协议错误（校验器返回 0 但 stdout 不是严格 JSON 对象）、读写失败、输出目录已存在、校验器或材料运行前后发生变化、审计记录无法写入、准入档发布失败等。 |

## 拒绝（1）与执行错误（2）的区别

- **1（拒绝）** 是校验器对候选内容的正常裁决：候选语义不合格。闸门只做记录，不修补
  候选，不发布准入档，也不沿用或回退任何旧产物。
- **2（执行错误）** 是平台、协议或 IO 层面的问题（超时、无法启动、非法 JSON 输出、
  目录冲突、读写失败等），与候选语义本身无关，需要排查运行环境或数据链路。

两类失败都保证：CLI 的 stdout 为空、本轮不产生 `admitted-config.json`。

## 输出目录策略

`--output-dir` 必须是全新的：闸门用排他创建，目录已存在时立即退出 2，不覆盖任何内容、
不借用旧准入档、不往里写任何文件。所有产物只写入本次新建的目录。

## 产物布局（每个运行目录）

- `candidate.json`：本次候选的字节快照（实际交给校验器的就是这个文件）。
- `stdout.txt` / `stderr.txt`：校验器原始 stdout/stderr 字节。用 `write_bytes` 保存，
  修正了旧探针文字模式把 CRLF 写成 CRCRLF 的问题。
- `execution.json`：审计记录，包含时间、完整命令与 cwd、Python 与闸门版本、timeout、
  候选/校验器/材料 SHA256、`validator_exit_code`（超时未返回时为 `null`）、
  `gate_exit_code`、明确的 `status`/`reason`、产物位置。
- `admitted-config.json`：仅准入时存在。先写同目录 `admitted-config.json.tmp`，再用
  `os.replace` 原子发布；字节与校验器原始 stdout 完全一致。

## 时序与失败保证

- 先保存审计记录与原始输出，最后才原子发布准入档；审计或发布任一保存失败 → 非零退出
  且不发布。
- 校验器与材料在调用前后各算一次 SHA256，不一致即不放行（退出 2）。
- 若连 `execution.json` 都无法写入，会在 stderr 明确说明，绝不伪造成功记录。

## E06 边界

- 唯一后端是固定的 E06 专用校验器与 `data/synthetic-evidence-e06.md`；两者路径按本闸门
  文件位置解析（`__file__` 推导项目根，不硬编码用户路径），调用使用当前 Python 解释器
  （`sys.executable`）。
- `subprocess.run` 始终 `shell=False`、`capture_output=True`、timeout 为正的有限秒数，
  不开放任意 shell 命令，不新增依赖，每次只处理一份候选。
- 不宣称通用证据语义验证，不涉及知识库或模拟闭环。

## 测试与验收

```
python -m unittest discover -s tests -t . -v
```

标准库 `unittest`，目前共 20 個用例；真實 CLI 與 mock 錯誤注入分開標註：

- `RealCliTests`：真实调用 CLI 子进程与真实 E06 校验器（平台实测性质）。
- `MockedErrorPathTests`：用 `unittest.mock` 替换 `subprocess.run` 模拟超时、无法启动、
  崩溃退出、校验器返回 0 但非法 JSON 等错误路径，只验证闸门自身的错误控制逻辑，
  不视为平台实测。

初版 0.1.0 歷史實測：15 个用例全部通过；验收驱动器对真实 CLI 正常/故障输入共 21 项真实断言
全部通过。测试运行命令、退出码与原始 stdout/stderr 字节、验收报告均保存在
`experiments/config-gate-validation-2026-11-12/`。

## 实现与核对

- 实现与实测：DeepWorks（2026-11-12）。
- 獨立複核與修正：Codex。修正相對輸出路徑、發佈後審計寫入、JSON 數值溢位；新增 5 項回歸，其中 3 項先失敗、修正後全數通過。原始失敗及修正後輸出已保留。
- DeepWorks 最終復驗：完整 20 個測試、正常及故障 CLI 均通過；最終檔案雜湊與平台驗收一致。README 與開發日誌由 Codex 同步。

## 0.1.1 的發佈契約

候選與輸出路徑先解析成絕對路徑，從其他工作目錄使用相對 output-dir 亦可執行。浮點數溢位（例如 1e999）列為輸出協議錯誤。

所有審計寫入均在原子發佈前完成。execution.json 的 admitted_published=true 是已審計的發佈意圖；消費者必須同時核對本輪退出碼 0、status=admitted 與最終 admitted-config.json，不能僅憑審計欄位放行。若程序在發佈前中斷，可能留有審計或 .tmp 檔，這些都不能當准入檔。

已驗證的例子：UNKNOWN 物資數進入准入清單 → 真正調用 E06 校驗器 → 閘門退出 1、stdout 空、沒有 admitted-config.json。超時／無法啟動／審計或原子重命名失敗等測試用 mock，並非平台實際發生事故。

可重跑：`python -m unittest discover -s tests -t . -v`。每次業務呼叫的 output-dir 都須換新名字，保留舊結果。
