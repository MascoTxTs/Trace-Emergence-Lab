# 阶段② 精简交接（handoff-stage2）

**范围**：详情场景静态版（无转场，直接切换）+ 总览可读性修正。未 commit/push/发布，未改冻结数据/研究规则。

## 实际修改
- `src/viewer_static/starmap.js`：新增详情模式（`enterDetail/exitDetail/inDetail/setDetailSlot/setDetailFrameCb/setDetailNeighborCb`）、邻居聚合、斐波那契右半球排布、`setViewOffset` 对齐槽位、Lissajous 微动、流光、非邻居远景虚化、邻居点击直接切换、详情轨道微调（±25°/±15° + 1.2s 回中）。可读性修正：`roleCoreR` 0.30→0.42、shader 核心 `coreR` 0.125→0.20 + 核心 alpha 1.0、星尘更暗更小（0.6–1.6px / 0.06–0.30）、旋臂角向噪声 ×0.72。
- `src/viewer_static/motion.js`：`enter/exit` 分派——map 带 `enterDetail` 且非 legacy 回退时走静态详情（`enterDetail3D/exitDetail3D`），否则保留旧 legacy 300ms 淡入淡出 + 旧电影时间线（dead path，阶段③替换）。新增全屏 overlay 结构（`.imm-stage` canvas 舞台 + `.imm-labels` 标签层 + `.imm-left` 左列），canvas 搬入/搬回 + resize，槽位/安全区测量，邻居标签 DOM 池，邻居点击直接切换。
- `src/viewer_static/style.css`：详情场景样式（左列 `clamp(320px,34vw,480px)` 玻璃面板、返回胶囊按钮、数据面板、标签层、安全区）；`.starmap-canvas` 内 `--star-node-a` `#eaf0fb`、`--star-node-b` `#5f9dff`（A/B 一眼可分）。
- `tests/js-detail-test.mjs`（新增）：mock-THREE 详情全链路回归。
- `tests/js-motion-test.mjs`：第 3 节注释更新（阶段②语义）。

## 检查（真实 stdout/stderr/exit，存 `.deepworks/tmp/stage2/*.out.txt`）
- `node tests/js-bootstrap-test.mjs` → exit 0（ALL PASSED）
- `node tests/js-channel-test.mjs` → exit 0（legacy 300ms 淡入淡出路径完整保留）
- `node tests/js-motion-test.mjs` → exit 0（第 3 节仍测保留的 legacy 旧时间线）
- `node tests/js-detail-test.mjs` → exit 0（邻居聚合/排布/setViewOffset/微动/流光/exit 恢复/motion 静态详情生命周期）
- `python -m unittest discover -s tests` → exit 0（130 tests OK）
- `node --check` 三个 JS 通过。

## 真实数据聚合验证（js-detail-test，不造数）
- 含重复 edges 的 network：role-00 ↔ role-01 双向（outgoing=2 / incoming=1 / count=3），role-02 单向出（2），role-03 单向入（1），role-04/05 无关 → 邻居 3 个，按 count 降序，条数来自 edges 实际记录，无 count/round 字段时如实计数。

## 失败/受限
- 无测试失败。
- **真实设备视觉与性能未实测**（本环境不做浏览器截图/真机操作）：详情构图观感（相机距离 DETAIL.camDist=26、邻居半径、槽位对齐、旋臂可读性改善）待外部真实浏览器核对；1080p 中档 p95、真实 WebGL/shader 编译仍待验证。
- 邻居安全区外推用简化投影（mock），真实屏幕投影下的径向避让待外部浏览器核对。

## 未实现 / 偏差（阶段③-⑥ 范围，本轮不做）
1. **进入/退出转场**：阶段②直接切换；旧彩色吸积盘黑洞时间线在主路径已不触发，但代码仍保留在 legacy 分支（阶段③替换为新光子环黑洞幕布）。
2. **角色间滑行跳转**：邻居点击目前「直接切换」（`onDetailNeighbor`），滑行接口位置已留（`_detailNeighborCb` / `_detailPickAt`），阶段④扩展。
3. **退出反向还原**：阶段②退出即 `exitDetail` 恢复相机/位置 + 搬回 canvas，无反向时间线（阶段⑤）。
4. **减少动态/性能/回退**：详情微动/流光已在 `_reducedNow()` 下停、流光仅高/中档；但首 90 帧实测定档、运行时 context-loss 动态回退、完整 dispose 审计仍是阶段⑥待办（未宣称）。
5. **规格矛盾保守记录**：被点星「投影中心对齐槽位」与「持续微动」并存——实现为「setViewOffset 让被点星基准位置对齐槽位，微动是围绕基准的小幅 Lissajous 呼吸（0.5 单位）」，基准对齐 + resize 重测，漂移叠加其上；文字不加 blur，清晰优先。
6. **更多邻居（>12）标签**：仅前 12 带名字 + 连线标签，其余悬停才出名字标签（由 map `hoverRole` 经 frameCb 驱动），已实现但未经真实浏览器视觉核对。

## 入口
- 首页 8767（只读查看器，隐藏后台）→ 点星点进入 3D 详情（直接切换）；返回按钮/Esc/popstate 退出；邻居星点击直接切换角色。
- 渲染模式确认：`container.dataset.renderMode="three3d"`（3D 银河），详情 overlay 类 `.imm-detail`（无 `.imm-hole`/`.imm-ring` 旧黑洞）。

## 只读核对补充（阶段②完成前，已处理）

1. **setViewOffset 符号修正**：原实现 `offset = (sx−w/2, sy−h/2)` 符号反向——相机 lookAt 被点星时其投影原在屏幕中心，Three r128 正 offset 使投影往负（左/上）方向移，正确公式为 `offset = (w/2−sx, h/2−sy)`。已用真实 Three 投影验证（`.deepworks/tmp/verify-viewoffset.mjs`，fov 42 / dist 26，1745×982 与 800×600 多槽位）：正确公式误差 ≈0（1e-13），错误公式使槽位 (200,140) 投影到 (1545,842)（对称反向）。测试不再只测「方法被调用」，改为断言 `offset = w/2 − sx` 的精确值（`js-detail-test` 第 3 节）。
2. **count/round 优先（用户规格）**：`_aggregateNeighbors` 现按 task-spec 第八节——edge 带 `count`/`round` 字段且为有限数时优先使用（权重 = count、标签 t = round），缺失才按记录计数 / 取 `network.t`。当前冻结 edges 无 count/round 字段，故仍走聚合，无编造。
3. **冻结原始 trace 基准核对（端到端）**：从 `DataStore.network()`（只读，不重跑模拟）导出 seed=2 真实数据，JS 端 `enterDetail("role-01")` 验证——beta0 与 beta1 的 t10 均**仅 1 名邻居 `role-74`，方向 `role-01→role-74`（outgoing=1 / incoming=0 / count=1）**；t0 无 edges → 邻居为空。与外部基准一致（`.deepworks/tmp/verify-detail-real-data.mjs`，exit 0）。
4. **canvas DOM 次序还原（真实页面回归）**：外部实测 role53/seed2/t10 主星落右下（原 offset 反向已修）+ 退出后 canvas 被 `detailMapHost.appendChild` 到面板末尾（图例/三个参数面板之后）。修复：`mountDetailCanvas` 进入时保存 `canvas.nextSibling`，`unmountDetailCanvas` 用 `insertBefore(canvas, nextSibling)` 精确插回原位置（原下一兄弟不在宿主或原为末尾则 append 兜底），退出/cleanup 共用同一插回逻辑。新增测试覆盖连续进出×2 + resize 取消 + 退出后 resize 不再触发，断言 index 与 nextSibling 引用一致（`js-detail-test` 第 8 节）；`jsdom-stub` 补齐 `nextSibling`/`previousSibling` 与 `insertBefore` 先移除旧宿主。

## 下一步
阶段③：进入转场 + 黑洞幕布（光子环 + 引力透镜，替换 legacy 旧时间线，实现第七节时间线与集中 CINEMA 参数）。
