# 阶段⑥ 分阶段 profile 采样指引（外部真实浏览器操作；2026-11-19 r9 基建）

目的：定位真实 1080p/mid 下 enter/exit p95≈33–42ms、>32ms 帧约 6% 的真实根因。
本轮已落地 QA 归因基建（motion.js / starmap.js / app.js r9；八套测试 exit 0），全部数据经可见 QA 面板读出，不用 CDP。

## 前置
- 入口：`http://127.0.0.1:8767/?imm-debug=qa#/seed/2`（刷新后、首次进入详情前操作；服务器已在 8767 运行）。
- 保持：1920×1080 / DPR≈1 / tier=mid / cinema=full；关闭其他 GPU 占用页面，不开重复 3D 预览。

## 第一步：常规 20 轮（不点 GPU 探针）
1. 刷新页面（保留 `?imm-debug=qa`）。
2. 点「20 轮真实进出基线」。
3. 每轮完成后 qa-log 新增两行归因：
   - `第 i 轮 enter 归因: lag p50=…/p95=…/max=… | hist[~4.2:n …] | longframes=[{mode,at_ms,interval_ms,lag_ms,prev_render:{seq,gap_ms,drive_ms,proj_ms,render_ms,gpu_finish_ms,dom_ms}}…]`
   - `第 i 轮 exit 归因: …`（同格式）
4. 结束后保存 qa-log 全文（含 RESULT-BASELINE 与逐轮归因行）。

**判读口径（真实证据 → 结论）：**
- `lag_ms` 小（<5ms）→ 帧准时开始，长间隔是合成器/GPU 层停顿（不是主线程 JS）。
- `lag_ms` 大（接近 interval_ms）→ 主线程被其他任务阻塞（GC/样式/其他脚本）。
- `prev_render.render_ms`：长帧前渲染帧的 3D 提交 CPU 耗时；小（<5ms）+ 间隔 33ms → GPU 排队/完成远慢于提交。
- `prev_render.gap_ms`：长帧时刻距上一渲染帧结束的空隙。
- `at_ms` 的分布模式：是否周期性（如每 ~150ms 一次）。
- `hist[...]`：间隔直方图（240Hz 4.17ms 量子分桶）。若长间隔全部落在 `~33.3`/`~41.7` 桶 → 量子化停顿（vsync/GPU 调度），而非随机主线程抢占。
- 诊断区 `profile(转场渲染帧分阶段CPU)` 行：drive/proj/render提交/dom 各段 p50/p95（n 为转场渲染帧数）。
- 诊断区 `longframes(>32ms归因,最近3条)` 每秒刷新实时可见。

## 第二步：GPU finish 探针（量化真实 GPU 帧耗）
1. 点「GPU finish 探针: 关」按钮 → 变「开」。
2. 刷新页面（保留参数）→ 重新点「20 轮真实进出基线」跑完整 20 轮。
3. 读取诊断区 `gpu(finish探针)` 行：`n/p50/p95/max`（含 CPU 提交+GPU 完成的真实每帧耗时）。
4. 完成后点探针按钮关闭。**注意：探针期间的 p95 结果只作归因，不作为达标/未达标结论**（探针强制每帧同步，正常路径是异步提交）。

## 需要保存的证据
- 第一步 qa-log 全文（逐轮归因 + RESULT-BASELINE）。
- 第二步 qa-log 全文 + `gpu(finish探针)` 行数值。
- （可选）`GPU timer query` 行显示 EXT_disjoint_timer_query_webgl2 是否可用。

## 之后（DW 侧）
拿到数据后按证据实施定向优化（保留 32ms 阈值与设计语义），再由外部复测。
