# 规则角色基线模拟（sim-baseline）规格

以已冻结的 120 人 v1 机制核心（`src/information_feedback.py` 0.1.1）为唯一机制来源，只新增薄导出 CLI（`src/sim_baseline_export.py`），不改研究规则、不改冻结实现、无新依赖、不调用 LLM。同版本+种子+条件下产物跨进程位元组一致（SHA256 相同）。

## 运行方法

```powershell
python -m src.sim_baseline_export --seed 0 --beta 1 --output-dir out/run0-b1            # 默认 10 轮
python -m src.sim_baseline_export --seed 0 --beta 1 --rounds 30 --output-dir out/perf   # 技术性能验收
python -m unittest discover -s tests -t . -v                                             # 测试
```

产物（output-dir 内）三份：`messages.jsonl`（每消息一行）、`snapshots.jsonl`（每轮每角色，含 t0）、`config.json`（确定性配置 + 完整 Git SHA + 九卡向量 + 全图 + 初始持有 + 材料/规则标识）。

- messages 字段：`run_id,seed,beta,round,sender,receiver,clue_id,was_new,is_first_this_round,adopt_judged,adopt_outcome,receiver_vote_before,receiver_vote_after,k_sender,k_receiver,k_receiver_after,feedback_weight_before,feedback_weight_after`。
- snapshots 字段：`round,role,vote,m,k,received`。
- 口径：`m`＝采纳 P 卡数（|B∩私有卡|，同查看器 `_p_count`）；`k`＝去重接触卡数；`received`＝当轮收件数。

## 默认假设表

| 项目 | 默认值 | 来源 | 状态 |
| --- | --- | --- | --- |
| 人口／网络 | 120 人，全互通无自环 | research-notes / 120-protocol | 已冻结 v1 |
| 初始持有 | 3 共用卡 + 1 张 P（每连续 20 人同一 P） | 120-protocol | 已冻结 v1 |
| 轮数 | 10 同步轮（`--rounds 30` 仅性能验收） | 120-protocol | 已冻结 v1 |
| 采纳 | 首次新卡 q=0.8 试一次，重传不重试 | 120-protocol | 已冻结 v1 |
| 得分／平手 | 等权去重加总；个体与群体平手 A→B→C | 120-protocol | 已冻结 v1 |
| 干预 | β0/β1 只改接收者权重 1+βk | 120-protocol | 已冻结 v1 |
| 选卡／乱数 | 固定排序均匀选轮初卡；共同键控 U（hash_u，不含 β） | 120-protocol | 已冻结 v1 |
| m/k/received | m=采纳 P 数、k=去重接触、received=当轮收件 | 查看器口径（q=1 数据沿用） | 已冻结 v1 |
| 同步投票口径 | 逐条采纳回放的局部票；每轮边界快照为正式票，末轮边界定群体决策 | 本任务新增 | 待我确认 |
| 新鲜度字段 | was_new（轮初新鲜）与 is_first_this_round（同轮首次）分开记录 | 本任务新增 | 待我确认 |
| 反馈权重前后值 | 1+βk，轮边界生效，重复不增量（不称每条消息立即改抽样） | 本任务新增 | 待我确认 |
| 输出确定性 | UTF-8 LF、排序、无时间戳/输出路径/耗时；跨进程 SHA256 一致 | 本任务新增 | 待我确认 |
| Git SHA 记录 | 记录导出时 HEAD 完整 SHA（`--git-sha` 可注入） | 本任务新增 | 待我确认 |

## 覆盖差异

- 覆盖：复用冻结核心的确定性重放导出；12 人手算 fixture（固定送达）；同步性/无自环/配对环境；跨进程 SHA 一致；120×30×1 性能落盘。
- 不覆盖／不冒充：非 v1 正式 10 轮实验结果、非 q=1 敏感性／查看器数据、非现实渠道或人类机制证据。本基线 q=0.8；q=1 属既有敏感性数据。
- 未定规则不悄悄定案：上表「待我确认」项需研究者确认后才可并入正式结果口径。
