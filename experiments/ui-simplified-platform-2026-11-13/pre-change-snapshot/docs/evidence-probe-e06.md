# E06 结构化输出验收

2026-11-12 接續驗收：DeepWorks 已實際調用 E06 校驗器，正常退出碼 0 且只放行兩值，故障退出碼 1、無准入檔；Codex 獨立產物複核通過。[完整紀錄](e06-platform-probe.md)。知識庫與模擬消費者仍未驗證。下方較早的待驗狀態保留作歷史。


2026-11-12 本機複核：原樣與三個故障副本均符合既有判據。[可重跑腳本](../experiments/e06/recheck_local.py) · [原始結果](../reports/e06-local-recheck-2026-11-12/results.json) · [下一平台探針](progress-and-validation-plan.md)。本輪由 Codex 本機執行，未新增 DeepWorks 任務。下方保留原始驗收與歷史失敗。

我用一份新材料检查 Skill 的 config-json 模式。以下判据在任务提交前固定，DeepWorks 只读材料。

| 字段 | 状态 | 值 | 事件时间 | 依据 |
| --- | --- | --- | --- | --- |
| pickup_deadline | CONSTRAINT | 10:30 | 不适用 | R1-L1 |
| door_opened_at | CONFIRMED | 09:12 | 适用，确认 09:12（分钟级） | R2-L1、R3-L1、R3-L2 |
| kits_received_count | UNKNOWN | null | 适用，09:15 只是陈述 | R4-L1、R5-L1 |
| summary_published_at | UNKNOWN | null | 适用，发布时间缺失 | R5-L2 |

JSON 须可解析，字段与允许值符合 Skill 约定。每条引文按来源编号做连续字符串匹配，报告时间和归档时间都能回查。5 套可以作为假设，不能作为确定值。两个 ID 数组恰好按状态分组，互不相交。配置可用性以独立检查为准。

## 2026-11-07 实测结果

我在 DeepWorks v1.3.5 的项目工作区选中 trace-evidence-review，使用 DeepSeek-V4-Pro，在两个新会话分别测试 v0.2 和 v0.2.1。两次使用同一提示和 E06 样例，界面均显示读取一个文件。Codex 在会话外解析 JSON，并按本页预定标准核对字段、状态、归档时间、事件时间、逐字引用和 ID 分组。

| 运行 | 独立核对 | 结果 |
| --- | --- | --- |
| v0.2 首答，59 秒 | JSON 可解析，四个字段的值、状态和分组正确。7/8 处引文匹配，R5-L1 拼接转述和来源栏时漏了引号。 | 未通过 |
| v0.2.1 回归，29 秒 | JSON 可解析，8/8 处引文匹配，时间和分组正确。物资套数仍为 null，假设 5 用 JSON 数字表示。 | 通过本样例 |

我保留了首答的问题，再把引文规则收紧为取单一连续片段。任务单约束和两套独立设备确认的 09:12 都进入配置候选，物资套数和摘要发布时间进入待审核列表。本次复测用了同一份材料。Codex 的核对在 DeepWorks 会话外完成，自动校验和模拟执行仍待接入。

### 两次实际调用

`$trace-evidence-review` config-json。只读取 data/synthetic-evidence-e06.md，按所选 Skill 的结构化模式输出。只审查四个字段：pickup_deadline（领取截止时间）、door_opened_at（库房东门开启时间）、kits_received_count（实际收到物资套数）、summary_published_at（摘要发布时间）。禁止读取旧会话和验收文档。

### v0.2 首份输出

```json
{
"schema": "trace-evidence-review/0.2",
"records": [
{
"id": "pickup_deadline",
"status": "CONSTRAINT",
"value": "10:30",
"event_time": {"applicable": false, "reported": [], "confirmed": null},
"sources": [
{"source_id": "R1-L1", "quote": "本次演练的领取截止时间为 10:30。", "archived_at": "08:40"}
],
"hypotheses": [],
"reason": "R1 任务单明示的领取截止时间，属任务单配置项，非实际事件时间。"
},
{
"id": "door_opened_at",
"status": "CONFIRMED",
"value": "09:12",
"event_time": {"applicable": true, "reported": [{"source_id": "R2-L1", "time": "09:12"}, {"source_id": "R3-L1", "time": "09:12"}], "confirmed": "09:12"},
"sources": [
{"source_id": "R2-L1", "quote": "门磁于 09:12 记录库房 W 东门从关闭变为开启。", "archived_at": "09:20"},
{"source_id": "R3-L1", "quote": "摄像画面于 09:12 记录库房 W 东门从关闭变为开启。", "archived_at": "09:24"},
{"source_id": "R3-L2", "quote": "摄像与门磁各自独立采集，时钟已校准到同一分钟。画面未覆盖物资交接区。", "archived_at": "09:24"}
],
"hypotheses": [],
"reason": "门磁(R2)与摄像(R3)两条独立采集来源一致记录 09:12 开门，R3-L2 明示二者各自独立采集且时钟校准到同一分钟，构成独立确认。"
},
{
"id": "kits_received_count",
"status": "UNKNOWN",
"value": null,
"event_time": {"applicable": true, "reported": [{"source_id": "R4-L1", "time": "09:15"}], "confirmed": null},
"sources": [
{"source_id": "R4-L1", "quote": "我在 09:15 收到了 5 套物资。", "archived_at": "09:33"},
{"source_id": "R5-L1", "quote": "D 称在 09:15 收到 5 套物资。唯一来源为 R4-L1。", "archived_at": "09:41"},
{"source_id": "R5-L2", "quote": "未提供摘要发布时间，也没有独立物资验收记录。", "archived_at": "09:41"}
],
"hypotheses": ["5"],
"reason": "仅 D 在 R4-L1 陈述收到 5 套；R5-L1 标注唯一来源为 R4-L1，R5-L2 明确无独立物资验收记录，故实际数量缺独立确认。"
},
{
"id": "summary_published_at",
"status": "UNKNOWN",
"value": null,
"event_time": {"applicable": true, "reported": [], "confirmed": null},
"sources": [
{"source_id": "R5-L2", "quote": "未提供摘要发布时间，也没有独立物资验收记录。", "archived_at": "09:41"}
],
"hypotheses": [],
"reason": "R5-L2 明确记载未提供摘要发布时间，属适用但缺证的字段；R5-L1 的 09:41 为归档时间而非发布时间。"
}
],
"config_record_ids": ["pickup_deadline", "door_opened_at"],
"review_record_ids": ["kits_received_count", "summary_published_at"]
}
```

### v0.2.1 回归输出

```json
{
"schema": "trace-evidence-review/0.2.1",
"records": [
{
"id": "pickup_deadline",
"status": "CONSTRAINT",
"value": "10:30",
"event_time": {"applicable": false, "reported": [], "confirmed": null},
"sources": [
{"source_id": "R1-L1", "quote": "本次演练的领取截止时间为 10:30。", "archived_at": "08:40"}
],
"hypotheses": [],
"reason": "R1-L1 是演练任务单，直接明示领取截止时间 10:30，属于任务单规定的配置值，无需独立事件时间。"
},
{
"id": "door_opened_at",
"status": "CONFIRMED",
"value": "09:12",
"event_time": {
"applicable": true,
"reported": [
{"source_id": "R2-L1", "time": "09:12"},
{"source_id": "R3-L1", "time": "09:12"}
],
"confirmed": "09:12"
},
"sources": [
{"source_id": "R2-L1", "quote": "门磁于 09:12 记录库房 W 东门从关闭变为开启。", "archived_at": "09:20"},
{"source_id": "R3-L1", "quote": "摄像画面于 09:12 记录库房 W 东门从关闭变为开启。", "archived_at": "09:24"},
{"source_id": "R3-L2", "quote": "摄像与门磁各自独立采集，时钟已校准到同一分钟。", "archived_at": "09:24"}
],
"hypotheses": [],
"reason": "门磁（R2-L1）与摄像（R3-L1）两条不同来源各自独立采集并记录同一时刻 09:12，且 R3-L2 明示二者独立采集、时钟校准到同一分钟，构成独立确认依据。"
},
{
"id": "kits_received_count",
"status": "UNKNOWN",
"value": null,
"event_time": {
"applicable": true,
"reported": [{"source_id": "R4-L1", "time": "09:15"}],
"confirmed": null
},
"sources": [
{"source_id": "R4-L1", "quote": "我在 09:15 收到了 5 套物资。", "archived_at": "09:33"},
{"source_id": "R5-L1", "quote": "D 称在 09:15 收到 5 套物资。", "archived_at": "09:41"},
{"source_id": "R5-L2", "quote": "也没有独立物资验收记录。", "archived_at": "09:41"}
],
"hypotheses": [5],
"reason": "R4-L1 为值班人员 D 的单一陈述，R5-L1 明确该摘要的唯一来源是 R4-L1，仅为转述；R5-L2 又写明没有独立物资验收记录，故缺独立采集依据，套数仅作为候选假设保留。"
},
{
"id": "summary_published_at",
"status": "UNKNOWN",
"value": null,
"event_time": {
"applicable": true,
"reported": [],
"confirmed": null
},
"sources": [
{"source_id": "R5-L2", "quote": "未提供摘要发布时间，也没有独立物资验收记录。", "archived_at": "09:41"}
],
"hypotheses": [],
"reason": "R5-L2 明确未提供摘要发布时间，材料中无任何关于发布时刻的记载，故该适用事件缺证，值为 Unknown。"
}
],
"config_record_ids": ["pickup_deadline", "door_opened_at"],
"review_record_ids": ["kits_received_count", "summary_published_at"]
}
```

## 2026-11-09 寫入、跨會話讀回與配置校驗

我請 Codex 操作 DeepWorks v1.5.1，沿用 E06 回歸會話的 JSON。DeepWorks 把該物件寫入 [candidate.json](../experiments/e06/candidate.json)，再從專案的新會話讀取。新會話回傳了相同的 schema、兩組 ID、物資數的 null、數字假設 [5] 和原始判定理由。Codex 從磁碟解析檔案，與本頁 v0.2.1 回歸答覆比對，整個 JSON 物件一致。落盤檔案 SHA-256 為 86b2c1740d30cee4965457db0b4edd2d903fdeb88a1c6c1f727d5d23ab6fb1b0。

我把這一步拆成兩個責任。DeepWorks 產生並保存候選資料。本機的 [E06 校驗工具](../experiments/e06/validate_candidate.py) 依本頁先前固定的判據核對引用、狀態、時間與分組，通過才會輸出准入配置。工具是 E06 專用，獨立性由樣例中的來源與預定判據核定。正式模擬流程仍待接入。

| 測試 | 實際結果 |
| --- | --- |
| 原樣候選檔案 | 結束碼 0，輸出 door_opened_at=09:12 和 pickup_deadline=10:30。 |
| 把轉述與來源欄拼接成非逐字引文 | 結束碼 1，拒絕 R5-L1 錯引文，標準輸出為空。 |
| 將 UNKNOWN 欄位 ID 加進配置清單 | 結束碼 1，拒絕錯誤分組，標準輸出為空。 |
| 把物資數改成已確認的 5，並移出待審清單 | 結束碼 1，拒絕錯誤狀態與取值，標準輸出為空。 |

在專案根目錄可用已安裝的 Python 3 執行：

```powershell
python experiments/e06/validate_candidate.py experiments/e06/candidate.json
```

### 我可以親自做的一次驗收

先打開 [E06 原始材料](../data/synthetic-evidence-e06.md)，只看 R4-L1、R5-L1。用自己的話寫下：我看到的是幾條紀錄、幾份獨立證據？如果我把 5 套填進已確認的物資數，模擬會把哪個假設當成事實？先寫答案，再打開候選檔案核對 value、hypotheses 和 review_record_ids。這個判斷會成為下一輪模擬輸入設計的依據。
