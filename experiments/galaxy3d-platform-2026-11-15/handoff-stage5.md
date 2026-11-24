# 阶段⑤交接（handoff-stage5.md，2026-11-17 真正反向退出）

> 本轮只做阶段⑤退出真正反向闭环：0–260 面板淡出 → 160–420 径向收拢 → 420–480 全黑换场 → 480–860 黑洞反向收缩 → 820 反坍缩 → 760–1100 镜头拉回；short 轻量淡出 / off 直切 / reduced 300ms 淡出；进入前独立保存完整总览快照；各退出时点 Esc/中断/快速再进安全。未推进阶段⑥。
> 定向复核补充（r2）：①黑洞圆心实时跟随（E 段镜头拉回先更新本帧相机，D 段每帧实时 `screenPointNow` 作圆心，不再固定 420 坐标）；②`?imm-debug=cinema` 新增「退出定位」控件（复用真实 `driveExit`，单调定位 0/200/420/450/600/760/800/840/860/1100，1100 真实完成解冻）。
> 规格索引：task-spec.txt 第十/十一/十四/十六节。测试原始输出：stage5-2026-11-17/test-{bootstrap,channel,motion,detail,debugpanel,travel,exit}-r3.{out,err,exit}（r1 初版、r2 圆心跟随+退出定位、r3 完成态状态行修复）。

## 一、实际改动文件

| 文件 | 改动 |
|---|---|
| `src/viewer_static/motion.js` | `CINEMA` 新增退出时间点（exitFadeMs 260 / exitCollapseStartMs 160–420 / exitHoldStartMs 420–480 / exitHoleStartMs 480–860 / exitStarReturnMs 820 / exitCameraStartMs 760–1100，随 exitMs 比例缩放）；`easeOutCubic`；`enter()` 的 `origin` 扩展保存 `overviewCam`/`filterRoles`/`matchCount`/`scrollX`/`scrollY`/`focusEl`（进入前、移动 canvas 前）；新增退出状态（exitMode/exitSwapped/exitPanelFaded/exitStarScreen）+ 方法 `beginExitFull/beginExitShort/driveExit/doExitSwap/exitStatic/exitStaticFade/abortExit`；`exit()` 按 full/short/off/reduced 分派；`exitDetail3D` 改为 `exitStatic`；`keyHandler` Esc 退出中 → `abortExit`；`tlFinish` 退出分支补 `removeCurtain`；`finishExit` 恢复焦点（preventScroll）+ scroll + `endExitReturn` + 清 detailMap；`jumpToEnd`/`cleanup` 退出/取消回 `overviewCam`。**r2 补充**：`driveExit` 调序（E 段镜头拉回先于 D 段黑洞收缩）、D 段圆心每帧 `screenPointNow(origin.role)` 实时投影（`exitStarScreen` 仅兜底）、新增 `debugExit` 状态导出 + `TV.motion.debugExitState()`、`debugPause/debugResume/debugSeek` 扩展 exit 模式、新增 `debugSeekExit`/`debugBeginExit`、面板新增退出定位控件（退出转场按钮 + 0/200/420/450/600/760/800/840/860/1100 按钮组）。**r3 补充**：新增 `debugLastMode`（最近调试模式，`tlFinish` 清 `tl.mode` 后仍保留），`debugUpdateStatus` 用 `tl.running ? tl.mode : debugLastMode` 判断，修复退出 1100 完成态状态行变回 s=1400ms。 |
| `src/viewer_static/starmap.js` | 新增 6 方法 `beginExitReturn/exitDetailForReturn/setExitCollapse/driveExitReturn/endExitReturn/screenPointNow`；`exitDetail(overviewCam)` 增加可选参数（静态退出回原总览位姿）。 |
| `src/viewer_static/style.css` | 末尾新增阶段⑤区段：`.imm-overlay.imm-exiting .imm-left/.imm-labels`（0–260 面板/标签淡出，opacity + pointer-events:none，不给 blur）。 |
| `tests/js-exit-test.mjs` | 新增阶段⑤回归测试（38 项断言：数值 + 时间线 + 生命周期 + 中断 + **圆心实时跟随 7a + resize 重测 7b**）。 |
| `tests/js-detail-test.mjs` | short/full/连续进出的退出断言按阶段⑤异步退出语义更新（推进退出时间线到完成）。 |
| `tests/js-travel-test.mjs` | 各 full 模式 `exit` 后补 `advanceFrames(1300)` 等待异步退出完成（避免残留 exiting 影响下段 enter）。 |
| `tests/js-debugpanel-test.mjs` | Esc 退出清理断言补 `advanceFrames(1300)`；新增「退出定位控件」断言（按钮组、420 换场、回拨拒绝、760/840 圆心、1100 真实完成解冻）。 |

## 二、实现要点（与规格第十/十一节对应）

- **进入前快照（关键修复）**：原 `origin` 只有 role/nodeEl/seed/beta/t/zoom；full `doSwap` 的 `endCinematic` 会清掉原相机所在的 `_cin`，`detail.savedCam` 只是飞近终点。现于 `enter()` 移动 canvas 前独立保存完整 `overviewCam` + 筛选 + scroll + focus，不依赖会被清的 `_cin`。邻居 travel 不覆盖快照（`_detail.savedCam` 由 travel `newDetail.savedCam = old.savedCam` 保留飞近终点，始终指向原点击星）。
- **0–260 淡出**：`overlay.classList.add("imm-exiting")`（CSS opacity，不给 blur；邻居连线由径向收拢幕布覆盖 + 换场时 3D 隐藏）。
- **160–420 径向收拢**：`drawReveal(detailSlot, Rmax·(1−easeInCubic))`——reveal 反向，圆内透明半径 Rmax→0，圆外黑收拢至全黑。
- **420–480 全黑换场**：`doExitSwap` → `exitDetailForReturn`（回银河原位 + 相机回飞近终点位姿 + 清详情但保留景深焦点在星）+ `setExitCollapse(1)`（被点星坍缩态）+ `unmountDetailCanvas`（canvas 搬回面板）+ 同步 resize + `screenPointNow` 取黑洞收缩圆心。
- **480–860 黑洞反向收缩**：`drawHole(星屏幕坐标, Rmax·(1−easeHole), ringEnvelope)` + 引力透镜复用（`lensBegin/lensUpdate/lensEnd`，圆边星场拉向圆心）+ 820 起 `setExitCollapse(1→0)` 反坍缩（scale 0→1、亮度回落）。**r2 圆心实时跟随**：D 段圆心不再缓存 420 换场坐标，改为每帧 `screenPointNow(origin.role)` 实时投影（E 段先更新本帧相机矩阵再投影），`exitStarScreen` 仅投影失败兜底。
- **760–1100 镜头拉回**：`driveExitReturn(easeFly)`——相机 world 位置 + target 双线性插值（无跳变）+ 景深复位（焦点星→中心、focusRange 10→400、bokehMax 1.6→0）+ 光丝渐显（0→1）。**r2 调序**：E 段提到 D 段之前，本帧相机先落位，D 段圆心才能跟随。
- **精确还原**：`finishExit` 焦点 `focus({preventScroll:true})`（降级 `focus()`）+ `scrollTo(scrollX, scrollY)`；退出任意当前角色（travel 后）仍回原点击星/原视角（`_detail.savedCam` 飞近终点 + `origin.overviewCam` 总览）。
- **perf**：`tlStart("exit", exitMs)` → `perf.transitionResults.exit`（真实 rAF 采样）。
- **off 直切 / short 合理淡出 / reduced 300ms 淡出**：见偏差 2/3。
- **调试验收面板（`?imm-debug=cinema`）**：显式 URL 机制保留（默认不存在）。**r2 退出定位控件**：面板新增「退出转场」按钮 + 0/200/420/450/600/760/800/840/860/1100 按钮组；`debugBeginExit` 复用真实 `beginExitFull → tlStart("exit") → driveExit`（不另造假时间线；不触发 history.back）；`debugPause/debugResume/debugSeek` 扩展 exit 模式，`debugSeekExit` 单调定位（回拨被拒），1100 先驱动真实终帧再 `tlFinish` 真实完成并解冻；Esc 清理、按钮不触发 skip；状态行区分 enter/exit（exit 显示圆心实时值）；面板标注「退出定位仅几何/幕布；CSS 文字过渡仍墙钟推进」，不当性能数据。**r3 状态行修复**：`debugUpdateStatus` 不再只依赖 `tl.mode`（`tlFinish` 会清空），改用 `debugLastMode` 保存最近调试模式，1100 完成态正确显示「退出 s=1100ms | 已完成 | 已解除冻结」。

## 三、偏差与保守假设

1. **反坍缩坍缩态锚定**：换场（420–480）即 `setExitCollapse(1)`，480–820 黑洞收缩期间被点星不可见，820 起 `setExitCollapse(1→0)` 反坍缩（easeOutCubic）。
2. **short 退出**：无黑洞/无收拢，`beginExitShort` 立即换场（回飞近终点 + 清详情）+ canvas 搬回 + 左列淡出，`driveExit(short)` 仅镜头拉回，时长 `shortMs`（450ms）。
3. **reduced 退出**：300ms 淡出，相机直回总览（无镜头/黑洞），canvas 先回面板、左列单独淡出。
4. **筛选/seed/beta/t 不强制回写**：详情会话中不被改写，退出天然还原；已保存快照供防御性核对。
5. **镜头拉回 world 双线性插值**（非严格反向贝塞尔）：world + target 双线性插值 + easeFly，无跳变、终点精确等于总览位姿。
6. **黑洞圆心实时投影**（r2 定向复核）：D 段孔/透镜圆心不再缓存 420 换场坐标，每帧 `screenPointNow(origin.role)` 实时投影（480–760 相机未动结果与换场坐标一致、760–860 跟随镜头拉回）；`exitStarScreen` 保留为投影失败兜底。

## 四、测试与验证（本轮实测，存档 stage5-2026-11-17/test-*-r3.{out,err,exit}）

- 全量 7 个 JS 测试 exit 0（bootstrap / channel / motion / detail / debugpanel / travel / **exit**，UTF-8 stdout/stderr/exit 分存）。
- `node --check` motion.js / starmap.js 通过。
- exit 测试 38 项断言：starmap 数值（driveExitReturn 0/0.5/1 world 插值连续 + 终点精确回总览 + 景深复位）、motion 时间线（full 各时段 t≈300 收拢 / t≈500 换场 uCollapse=1 / t≈850 反坍缩+拉回 / t≈1250 完成 dist≈118、off/short/reduced 分派、perf.exit finished）、生命周期（多次 travel 后回原点击星 + 非默认相机/筛选/滚动/焦点精确还原、快速再进）、中断（各退出时点 0/200/450/600/900ms Esc + resize/隐藏/reduced 立即清理、不复活、无幕布/inert/body 锁/RT 残留）、**圆心实时跟随（t≈500 圆心=换场坐标 / t≈760 ≈换场坐标 / t≈840 已随相机移动 / t≈860 孔 r≈0 且圆心跟随）+ resize 重测（换场后改视口继续驱动、无残留）**。
- debugpanel 测试新增「退出定位控件」断言：按钮组 0/200/420/450/600/760/800/840/860/1100、退出转场启动即冻结（幕布 + 已暂停）、seek 420 换场（canvas 搬回 + 已换场）、回拨 200 拒绝、seek 760/840 圆心显示、seek 1100 真实完成 + 解冻（active=false、幕布移除）+ **完成态状态行精确 DOM 文字 =「退出 s=1100ms | 已完成 | 已解除冻结」**（防 tl.mode 被清后变回 s=1400ms 回归）。

## 五、未验证项（待外部真实浏览器核对）

- 退出反向时间线的实际观感（收拢→换场→黑洞反向收缩→反坍缩→镜头拉回的连续性与节奏）、光环 2px 恒定厚度/透镜克制度（复用第七节幕布绘制，Node stub 只验证调用链）、光丝渐显与景深复位的连续观感、镜头拉回手感、退出后焦点/滚动真实浏览器行为、1080p 中档退出 rAF p95、连续进出 20 次 dispose 审计（阶段⑥）。
- 本轮为 Node/stub 逻辑基准，非视觉/性能通过。未 commit/push（本轮禁止）。

## 六、给外部核对的入口

- 页面：本机 127.0.0.1:8767 只读查看器（`/` 首页星图点任意星进入 → 详情内左上「← 返回星图」或 Esc 退出：full 走反向时间线；面板「电影转场」可切 full/short/off、调退出时长）。
- 退出定位逐帧核对：URL 追加 `?imm-debug=cinema`（或 `#imm-debug=cinema`）→ 面板「进入转场」+ seek 1400 完成进入 → 「退出转场」→ 点 0/200/420/450/600/760/800/840/860/1100 逐帧定位（圆心跟随可见；1100 真实完成解冻；Esc 可取消）。
- 快速逻辑复核：`node tests/js-exit-test.mjs`（退出反向全链路 + 圆心跟随）与 `node tests/js-debugpanel-test.mjs`（退出定位控件）与 `node tests/js-detail-test.mjs` / `node tests/js-travel-test.mjs`（退出回归）。
- Git：未 commit/push（本轮禁止）；改动文件见上表。
