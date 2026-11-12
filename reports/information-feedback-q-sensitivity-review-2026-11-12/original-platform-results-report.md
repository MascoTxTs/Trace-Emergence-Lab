# 信息回馈 q 敏感性批次：执行与只读复验结果

> 本文档记录 2026-11-12 q 敏感性 v1 批次的执行与复验事实。第一人称陈述为本次执行所做的事；
> 所有退出码均为实测值，不包含任何对独立复核结果的预写。

## 1. 状态摘要

- 原模型 80 次已执行：q=0.5 与 q=1.0 各 40 次（20 seed × β0/β1），全部在 2026-11-12
  首轮批次中完成，函数均正常返回（function_status 全为 ok），80 份完整 trace 已保存。
- q=0.8 的 40 次为冻结 v1 批次复用（按 hash 核对后引用），不是本次新模拟，也不算新样本。
- 原校验退出 1，原因是错误断言：原 driver 把 acceptance 条件式要求「当选 B 须至少 61 票」
  误写成「q=1 必须至少 61 票」，导致 38 个 q=1 合法选 A 的运行被误判为 invariant 失败。
- 本次只读复验没有新模型运行（model_calls=0），120 份 trace 全部确定性重放核对，
  190 项检查全部通过，只读复验退出码实测为 0（以实测为准）。
- 我未改动机理、种子、网格、核心源码、测试、材料、冻结配置协议或旧结果；快照与旧 v1
  批次保持原样。

## 2. 数据来源与证据链

| 对象 | 路径 | 校验 |
| --- | --- | --- |
| 新 80 份 trace 及原退出 1 记录快照 | `reports/information-feedback-q-sensitivity-review-2026-11-12/first-validation-failure/` | 80 份 gzip/raw JSON hash 逐一重核，与快照 results.json 记录一致 |
| 复用 40 份 q=0.8 trace | `experiments/information-feedback-120-v1-2026-11-12/` | manifest/results hash 与冻结值 `90c051db…`/`fc0a81e4…` 一致；40 份 trace hash 一致 |
| 冻结正式配置 | `experiments/configs/information-feedback-q-sensitivity-v1.json` | sha256 `8419662aaa667a79156c09c776f8bcdd84b03f0a17493342d5558c37d8049cdf`，approval=CONFIRMED_BY_OWNER、status=FROZEN_BEFORE_EXECUTION |
| 核心/材料/原配置 | `src/information_feedback.py`、`data/drafts/venue-hidden-profile-v0.1.md`、`experiments/configs/information-feedback-120-v1.json` | sha256 与冻结值一致 |

说明：快照内的 `run_batch.py` 是平台修正后复制的副本，其 sha256（`281ac798…`）与快照
manifest 记录的初版 driver hash（`c9b9a287…`）不同；我没有把该副本假称为初版。快照的
失败 manifest 与 execution.json 仍是原先退出 1 的记录。

## 3. 只读复验做了什么

我在 `experiments/information-feedback-q-sensitivity-revalidation-2026-11-12/` 写了一个
纯只读复验器（`revalidate.py`，sha256 `8b9bffc7…`）并经 wrapper 以 subprocess 真实执行，
`execution.json` 记录实际退出码 0。它不 import 模型模块、不调用 run_simulation，只复刻
核心 0.1.1 的纯函数定义做确定性重放：

- 逐份（120 份）：重放每轮全部消息的接收者/选中概率/卡片/轮初 k，重放首次投递与采纳
  判定，核对 K/B 更新、received/new_distinct/duplicates/adopted_new、scores/vote、
  全部 aggregates（mean_k/gini_k/std_k/senders_active/receivers_active/state_changed_roles/
  voting_roles）、final（choice/plurality/loss/full_scores）与全部结构不变量
  （人口 120、无自收、同步、B⊆K、去重、无 C 票、投 B 者 b≥7 且 B 中 P 卡≥4）。
- 正确票制检查：choice==B 当且仅当最终 B 票 ≥61（本场景无 C）；不强迫 q=1 选 B。
- 跨 q（40 个 seed/β 区块）：K 一致、B 嵌套 B(.5)⊆B(.8)⊆B(1)、q=1 时 B==K、投递字段
  一致、计数一致、每轮 B 票数随 q 非递减、最终损失非递增。
- 38 笔原误判记录为 historical validation failures，来源 function_status=ok 与
  invariant_ok=false 原样保留；复验结论另列 reviewed_invariant_ok / reviewed_vote_rule_ok，
  不覆盖来源状态。

K 不随 q 改变与 B 随 q 单调嵌套是程序约束（传播与 q 无关），我不把它们当作实证发现。

## 4. 结果

### 4.1 条件分布（每条件 20 个 seed 区块，单位是一个完整 120 人群体，不是 120 个独立样本）

| 条件 | B 命中 | 平均最终 B 票比例 | 平均 loss | 平均末轮 b |
| --- | --- | --- | --- | --- |
| q=0.5, β=0 | 0/20 | 0.085 | 5.00 | 5.18 |
| q=0.5, β=1 | 0/20 | 0.096 | 5.00 | 5.14 |
| q=0.8, β=0（复用） | 0/20 | 0.271 | 5.00 | 5.88 |
| q=0.8, β=1（复用） | 0/20 | 0.268 | 5.00 | 5.80 |
| q=1.0, β=0 | 2/20 | 0.442 | 4.50 | 6.34 |
| q=1.0, β=1 | 0/20 | 0.420 | 5.00 | 6.26 |

### 4.2 对比（配对方差均值；bootstrap 10000 次、seed 20261112、重复 choice 索引、
线性插值 95% 区间；无 p 值、无多重比较校正）

q 对比（每 β 内）：

- q0.5−q0.8：B 票比例 β0 −0.186 [−0.200, −0.172]，β1 −0.172 [−0.189, −0.155]；b 命中与 loss 差全 0。
- q1−q0.8：B 票比例 β0 +0.171 [0.154, 0.188]，β1 +0.152 [0.139, 0.165]；loss β0 −0.50 [−1.25, 0.00]（2 区块由 5 降到 0），β1 全 0。

β 对比（每 q 内）：

- q0.5：B 票比例 +0.011 [−0.003, 0.025]；mean_b −0.038 [−0.077, 0.002]。
- q0.8：B 票比例 −0.003 [−0.023, 0.015]；mean_b −0.078 [−0.120, −0.032]。
- q1.0：B 票比例 −0.022 [−0.041, −0.002]；b 命中 −0.10 [−0.25, 0.00]（β1 比 β0 少 2 次 B 命中）；
  loss +0.50 [0.00, 1.25]。q=1 下出现逆向 β 效果，我如实保留。

交互（q 与 β）：

- q0.5：(β1−β0) − (β1−β0 at 0.8)：B 票比例 +0.014 [0.0004, 0.028]；mean_b +0.040 [0.016, 0.060]。
- q1：B 票比例 −0.019 [−0.032, −0.005]；b 命中 −0.10 [−0.25, 0.00]；loss +0.50 [0.00, 1.25]。

全部零效应（q0.5/q0.8 的 b 命中与 loss 差）与逆向 β 效果均按原样保留，未做任何修饰。

## 5. 结论与边界

- 在冻结的 K 传播下，q 只改变采纳概率；B 票比例随 q 上升（0.085/0.271/0.442 量级），
  但除 q=1 的 2 个 seed 区块外，群体选择仍为 A；q=1 下 β 呈现逆向效果。
- 这是合成规则核心的探索性结果，不是科学结论或现实渠道证据。对比区间为探索性边际
  95% 区间，无 p 值、无多重比较校正；单元是 20 个 seed 区块，不是 120 个独立样本。
- 本轮只新增了复验目录与本文档；未提交、未推送任何 Git 变更。

## 6. 产物清单

- `experiments/information-feedback-q-sensitivity-revalidation-2026-11-12/revalidate.py`：只读复验器
- `experiments/information-feedback-q-sensitivity-revalidation-2026-11-12/run_revalidate_wrapper.py`：wrapper
- `experiments/information-feedback-q-sensitivity-revalidation-2026-11-12/execution.json`：实测退出码 0
- `experiments/information-feedback-q-sensitivity-revalidation-2026-11-12/results.json`：80 新 + 40 复用实际来源、复验结论、38 笔误判记录
- `experiments/information-feedback-q-sensitivity-revalidation-2026-11-12/analysis.json`：对比与 bootstrap 区间
- `experiments/information-feedback-q-sensitivity-revalidation-2026-11-12/paired-results.json`：逐 seed 值、差
- `experiments/information-feedback-q-sensitivity-revalidation-2026-11-12/manifest.json`：190 项检查、错误修正说明、source hash、复验脚本 hash
- 本文档 `docs/information-feedback-q-sensitivity-results.md`
