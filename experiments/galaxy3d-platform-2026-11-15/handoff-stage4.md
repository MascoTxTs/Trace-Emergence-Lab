# 阶段④交接（handoff-stage4.md，2026-11-17 角色间滑行跳转）

> 本轮只做阶段④角色间跳转闭环：二次贝塞尔相机滑行 + 临界阻尼弹簧 + 文字交叉淡入淡出 + 面包屑 + 快进/Esc + off/reduced + travelMs/perf。未推进阶段⑤⑥。
> 规格索引：task-spec.txt 第九/十一/十三/十四节。测试原始输出：stage4-2026-11-17/test-{bootstrap,channel,motion,detail,debugpanel,travel}-r1.{out,err,exit}。

## 一、实际改动文件

| 文件 | 改动 |
|---|---|
| `src/viewer_static/motion.js` | 新增 `travelMs` 参数管线（KEY/DEFAULTS/RANGES/UI_RANGES/params/setParam/resetParams）+ `easeTravel`；新增 `currentRole`/`crumbs`/`crumbEl`/`stageEl`/`swapDone` 状态；`renderRoleInto`/`openCard`/`fillEdgeLabelText`/`buildNeighborA11y` 改用 `currentRole`（`origin.role` 保留进入前快照）；新增跳转时间线 `travelTo/driveTravel/finishTravel/fastForwardTravel/cancelTravel` + 文字交叉淡入淡出 `stageRoleInto/beginSwapOut/commitStage/commitSwap` + 面包屑 `pushCrumb/buildCrumbs`；`onDetailNeighbor` 分派（off/reduced 直切、full/short 滑行）；`keyHandler`/`onEnterPointerDown` 跳转中快进；`tlTick/tlFinish` 路由 travel 模式；`exitDetail3D/removeOverlay/finishExit/cleanup/jumpToEnd` 清理 travel 状态。 |
| `src/viewer_static/starmap.js` | 新增 `travelTo/applyTravel/endTravel`（二次贝塞尔相机滑行 + 临界阻尼弹簧 + 景深焦点同步）+ `springCritDamped`/`quadBezier`/`segDist` 辅助；`_tick` 滑行期间跳过微动/流光/惯性/回中；`_detailPickAt` 新增连线（屏幕空间到线段 ≤10px）拾取；`exitDetail/destroy` 清理 `_travel`；面板新增「跳转时长」滑杆 + perf travel 展示 + 恢复默认含 travelMs。 |
| `src/viewer_static/style.css` | 末尾新增阶段④区段：`.imm-crumbs/.imm-crumb`（面包屑）、跳转交叉淡入淡出（`.swap-out/.swap-in`，仅 opacity+translateY，不给 blur）、`.imm-labels.swapping`（滑行隐藏旧标签）、`.imm-elabel` 连线标签可点。 |
| `tests/js-travel-test.mjs` | 新增阶段④回归测试（travelTo/applyTravel/endTravel 数值 + motion 时间线 + 快进/Esc/off/面包屑/travelMs）。 |

## 二、实现要点（与规格第九节的对应）

- **触发**：邻居星（`_detailPickAt` 半径）、连线（线段距离 ≤10px）、连线标签（`.imm-elabel` click）、无障碍按钮（`imm-a11y-item` click）→ `onDetailNeighbor(role)`。
- **相机**：`travelTo` 记录当前相机 world 位姿为起点；终点 = 详情位姿（方位保持、仰角 6°、`DETAIL.camDist=9`，与进入转场 approachDistance 一致）；控制点 = 起终点中点 + 当前可见连线 25% 长度的水平面垂直偏移；`applyTravel(p)` 沿二次贝塞尔插值相机位置并 `lookAt(lerp(旧星,新星,p))`，`easeTravel` = cubic-bezier(0.65,0,0.35,1)。
- **弹簧**：`springCritDamped(p)=1-(1+6p)e^(-6p)`（零初速临界阻尼阶跃，单调无过冲）；需移动角色 = 旧星∪旧邻居∪新星∪新邻居；新邻居→排布基位、旧邻居/旧星（非新邻居）→银河原位；`endTravel` 精确落位 + 重建连线/流光/高亮 + 提交 `_detail`。
- **文字**：0ms `stageRoleInto`（token++，渲染进暂存，骨架由 role.js 加载中承担）；`beginSwapOut`（旧标题/数据 0–240ms 上移 6px 淡出 + 固定旧测量 height）；260ms `commitSwap`（换标题文本 + 换入暂存内容 + 300ms 淡入 + `reflowDataHeight` 测新自然高做 height 240ms 过渡后安全释放）。
- **面包屑**：`crumbs` ≤5，去重前移；`.current` 高亮当前；点击 `onDetailNeighbor` 同滑行。
- **打断**：跳转中 pointerdown/按键（除 Esc/Tab）→ `fastForwardTravel`（150ms 到终态）；Esc → `cancelTravel`（安全退出详情）；均 `gen++` 作废未执行定时、`tlAbort`、不留 busy/inert/幕布/计时器、不复活过期数据。
- **perf**：`tlStart("travel", travelMs)` → `perf.transitionResults.travel`（真实 rAF 采样；调试采样不作性能证据）。

## 三、偏差与保守假设

1. **终距 9（已落实，撤销原「26」偏差）**：第九节「距对方 9」为硬口径，终点与 steady `DETAIL.camDist` 均取 9。邻居半径 [5,11] 与 dist=9 量级相当并非逻辑冲突——邻居用**真实投影（含 setViewOffset 光轴偏左）反向求解**精确落位到「右侧可读区」，真实半径不缩放不伪造，不退回 26。详见第三轮复验修正。
2. **文字清晰优先**（沿用阶段②裁决）：交叉淡入淡出只用 opacity + translateY(-6px)，不给 blur。
3. **跳转中「任意按键」**：Esc（退出）与 Tab（焦点遍历，a11y）除外，其余按键快进到终态。
4. **reduced 跳转**：300ms 整视图淡入淡出（无相机/弹簧/漂移/闪烁/流光），不另做 240/560 分相。
5. **面板高度过渡**：固定旧测量高度（height，非 min-height 占位）→ 换入/数据回调按事件测真实新自然高 → height 240ms 过渡 → 260ms 后安全释放；禁止每帧 layout，取消/退出释放。
6. **控制点方向**：规格未指定「偏离连线 25%」的方向，取水平面垂直方向（`cross(up, chord)`），弧线可见且克制。

### 外部审查补充轮（2026-11-17）

7. **修复① 相机首帧闪跳**：`travelTo` 为算 `camEnd` 先 `_setDetailCamera`，把真实相机暂置到终点位姿；若时间线首帧 `applyTravel(0)` 未先跑，独立渲染 rAF 会画出终点。修复：`_travel` 建立后立即 `applyTravel(0, 0)` 恢复相机到起点（world 位 + lookAt 当前可见位 + 焦点起点），`travelTo` 返回时相机 world == 起点，无终点闪跳。
8. **修复② 起点用当前渲染位**：原 `newStar` 取 `_data.pos[idx]`（原始银河 home）、控制点 chord 也用 home 位，而点中的邻居此刻已排版在旧详情附近——「沿当前连线滑向对方」应基于「旧星当前渲染位→target 当前渲染位」。修复：`lookStart`/控制点 chord 改用 `posArr` 当前渲染位（含微动/旧详情排版），`lookEnd` 保留 target 最终 home（弹簧目标、新详情位姿），全链路从当前可见位连续移动、无 0ms 瞬移。

### 第二轮审查补充（2026-11-17，仅阶段④）

9. **撤销「终距 26」**：见偏差第 1 条——终点与 steady detail.dist 均用 9，邻居前向锥 + 方向/深度/安全区调整保证可见（真实 seed2 β0 t10 角色 00 邻居 25/27/90 数值核验通过），不缩放透视不伪造数据，结束后不回弹 26。
10. **面板高度 height 过渡**：见偏差第 5 条——min-height 占位无法表达「新内容更高」，340ms 释放又会塌下；改固定旧高→测真实新自然高→height 240ms 过渡→安全释放，晚到 role/snapshot（`onRoleLoaded`/`onSnapshotLoaded`）触发重测，测量按事件、禁止每帧 layout、取消/退出释放。
11. **真实异步生命周期**：`tests/js-travel-test.mjs` 用 deferred fetch 验证「换入后（>260ms）/动画结束后（>520ms）才到」「快进后当前目标晚到仍显示」「旧角色晚到不覆盖（token+channel 双隔离）」「退出后不复活」。
12. **加载失败暂存路径**：失败信息跟随「当前目标」——换入前失败先 `pendingError` 暂存，`commitStage` 换入后补显示在可见面板；换入后失败立即显示；`renderRoleInto` 新目标清空旧失败；退出/取消释放；过期请求由 wrapCtx token + ctx 关闭双隔离。

### 第三轮真实浏览器复验修正（2026-11-17，仅阶段④）

13. **撤销「对称 fov 前向锥」错误**：r3 复验失败根因——我把邻居限制到光轴 fov 半角 21° 对称锥，但 `setViewOffset` 已把光轴/主星投到屏幕 x≈31（槽位），右侧可视锥不对称且更宽；对称锥让三邻居投影落在左数据面板（x 200–410）内、右侧星座区空白。改用**真实投影反向求解**：`_pushNeighborsOutOfSafeZone` 对每个邻居解 forward 分量 t 的二次方程（v=forward·t+right·vr+up·vu，|v|=1，D=dist+t·r），使真实半径 r∈[5,11] 的邻居投影**精确**落在「右侧可读区」[safeRight+40, w−40]×[48, h−48]；不再用迭代/对称角度近似，直接数值闭合。
14. **测试用真实 Three 投影矩阵**：`js-travel-test.mjs` 引入 `vendor/three.min.js` 真实 `Vector3`/`PerspectiveCamera`（含 `setViewOffset`/`updateMatrixWorld`/`project`），替换原 mock 假投影；断言覆盖真实 role00 三邻居 25/27/90 + 单邻居 role01 + resize（1280×720 与 900×1000）均落右侧可读区、不落相机后。
15. **线标签避开面板**：`updateDetailLabels` 中若连线中点 x<detailSafeRight（被左面板遮），取未被遮挡的可见线段（面板右边界→邻居）中点，优先可读，不把文字压在研究数据上（偏差口径：可读优先于几何中点）。
16. **travelTo 同步槽位/视窗偏移**：跳转时更新 `_detailSlot` + `_applyDetailViewOffset`（cfg 槽位随 resize 变化），反向投影落位依赖之。

### 第四轮外部预检补充（2026-11-17，仅阶段④）

17. **微动漂移 + 名字/线标签实际尺寸计入安全余量（保守处理）**：外部预检 r4 发现「角色90 名字 rect y705.99..725.36 越底边、角色25 线标签 x345..524 侵入左面板上沿」。根因：只保证 base 星心投影，未把「持续微动漂移（Lissajous 三轴正弦）+ 标签实际渲染尺寸」计入。修复：`_pushNeighborsOutOfSafeZone` 目标区按 `microScreenDriftPx=60`（漂移上界）+ 名字标签尺寸（labelNameW=52/NameAbove=12/NameBelow=7）内缩，星心 base 落更保守区，微动后名字 rect 不越底/顶/右、不压面板。
18. **降低微动振幅（可读/不裁切优先，未改角色/消息数据）**：原 `microAmpMin/Max=0.5/1.1` 在 dist=9 下投影漂移 ±200px（938·1.1·√3/9），叠加标签尺寸必越界且小半径邻居几何不可达；降为 `0.18/0.32`（相对漂移 √2·0.32/9·938≈47px 取 60 余量），微动仍可见。负向对照：旧振幅 1.1 越右/越底，新振幅 0.32 全落安全区。
19. **小半径邻居几何可达钳制**：r<dist 时邻居相对相机总偏角 sinθ≤r/dist，可达屏幕半径 = scalePx·tan(asin(r/dist))（r=5→33.7°→x≤825，r=11>9 球包围相机无限制）。目标点超可达圆（反向投影 disc<0 无解）沿「槽位→目标」方向收缩到圆边界（disc=0 恰可达），真实半径不缩放；可达圆被面板吃掉则贴左界兜底（记录）。
20. **标签运行时钳制（motion.js 兜底）**：`updateDetailLabels` 名字标签按实际尺寸（高 19px、向右 52px）钳制不越底/顶/右；线标签计入实际宽度（≈200px）钳制到 `[detailSafeRight+8, vw−40−200]`，中点被面板遮住时贴面板右界，可读优先（偏离几何中点，记录偏差）。

## 四、测试与验证（本轮实测）

- 全量 6 个 JS 测试全部 exit 0，r1（初版）/ r2（首轮审查修复）/ r3（第二轮审查修复）/ r4（第三轮复验修正）/ r5（第四轮预检）五轮独立存档 stage4-2026-11-17/（UTF-8 stdout/stderr/exit）：bootstrap / channel / motion / detail / debugpanel / **travel**。
- `node --check` motion.js / starmap.js / role.js 通过。
- travel 测试覆盖：travelTo 同角色/重入拒绝、贝塞尔控制点偏离、applyTravel(0/0.5/1) 相机沿弧线+弹簧移动+终点落位、endTravel 提交新详情+旧邻居回银河原位、motion 跳转时间线（busy/_travel/swap-out/swapping/swap-in/perf.travel/面包屑高亮）、快进 150ms 直达终态、Esc 安全退出不复活、off 直接切换、面包屑 ≤5、travelMs 钳位/reset。
- 审查修复断言（r2）：`travelTo` 准备后相机 world 不跳（== 起点）、lookStart 跟随当前渲染位（含微动偏移 ≠ home 快照）、lookEnd == target 最终 home、控制点偏离量 == 0.25 × 当前可见连线长（非 home 连线）。
- 第二轮审查断言（r3）：详情稳态距离 == 9、真实 seed2 角色 00 邻居 == 25/27/90 且半径 [5,11] 不缩放、面板高度固定旧高→晚到数据 height 过渡→退出释放、deferred fetch 异步生命周期（换入后/动画结束后/快进后晚到 + 旧角色不覆盖 + 退出不复活）、失败换入前暂存→换入后可见面板 + 换入后立即显示 + 仍可退出。
- 第三轮复验断言（r4，真实 Three 投影含视窗偏移）：详情稳态距离 == 9、真实 role00 三邻居 25/27/90 + 单邻居 role01 投影落右侧可读区 [safeRight+40, w−40]×[48, h−48] 且不落相机后、resize（1280×720 与 900×1000）前后均落安全区。
- 第四轮预检断言（r5，微动相位扫描）：真实 role00 三邻居 + 单邻居 role01 在「±amp 各轴 8 顶点 + 轴对齐 + 8 相位」极端微动采样下，名字标签 rect（含实际尺寸 52×19）不越底/顶/右、不压面板（1280×720 与 900×1000）；负向对照旧振幅 1.1 越界证明断言敏感（`.deepworks/tmp/verify-micro-drift.mjs`）。

## 五、保守假设与口径

- 跳转文字交叉淡入淡出的实际视觉节奏（0–240 出 / 260–560 入）、面板高度过渡、贝塞尔弧线观感、弹簧无过冲手感均为 CSS/着色器真实渲染，Node/stub 只验证调用链与状态机，不冒充视觉通过。
- `perf.transitionResults.travel` 为真实 rAF 采样入口（复用 enter/short 同一条 `transitionBegin/Frame/End` 链路）；调试验收面板（`?imm-debug=cinema`）仍只覆盖进入转场，未扩展到跳转逐帧。

## 六、未完成项（保留待办/阶段⑤⑥）

- **阶段④真实浏览器验收（明确剩余）**：终距 9 下邻居/线标签的真实渲染观感（Node 已用真实 Three 投影矩阵 + 微动相位扫描验证落右侧可读区且标签 rect 不越界，未过真实浏览器渲染像素）、微动振幅 0.32 下的实际视觉活力（漂移 ≈47px/720px，是否仍够「呼吸感」待观感确认）、线标签避让面板的实际可读性、面板 height 240ms 过渡观感、晚到 role/snapshot 数据落地后的重排高度、失败错误行在真实面板的可见/可退、打断矩阵、p95、连续跳转 dispose 审计——均待外部真实浏览器核对。
- **阶段⑤**：退出真正反向（当前 `exitDetail3D` 仍为静态返回）；本轮已保留 `origin` 进入前快照（含 `nodeEl`/role/seed/beta/t/zoom）与 `starmap._flyEnd`、travel 终点位姿，供⑤精确还原。
- **阶段⑥**：首 90 帧实测定档、运行时 context-loss 动态回退、完整 dispose 审计、无障碍逐项核对（进度表预置待办不变）。
- 阶段②遗留口径继续有效：count/round 字段冻结 edges 无、走聚合；`detailDelaysTimer` 已接线。

## 七、给外部核对的入口

- 页面：本机 127.0.0.1:8767 只读查看器（`/` 首页星图点任意星进入 → 详情内点邻居星/连线/连线标签/邻居键盘项 → 二次贝塞尔滑行；面板「电影转场」可调「跳转时长」、切 full/short/off；左上返回星图）。
- 快速逻辑复核：`node tests/js-travel-test.mjs`（跳转全链路）与 `node tests/js-detail-test.mjs`（进入时间线回归）。
- Git：未 commit/push（本轮禁止）；改动文件见上表。
