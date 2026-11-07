# E06 结构化输出验收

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
