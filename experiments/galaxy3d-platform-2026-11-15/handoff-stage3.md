# 阶段③交接（handoff-stage3.md，2026-11-16 中断恢复轮）

> 本轮只做阶段③中断恢复最小闭环：补 CSS、测试适配、交接。未重写已落盘的 motion.js/starmap.js 主体，未推进阶段④⑤⑥。
> 规格索引：task-spec.txt 第七/十一/十三/十四/十六节。测试原始输出：recovery-2026-11-16/test-{bootstrap,channel,detail,motion}.out。

## 一、实际改动文件

| 文件 | 改动 |
|---|---|
| `src/viewer_static/style.css` | 末尾追加阶段③区段：`.imm-curtain`（fixed 全视窗幕布图层，z-index 400，pointer-events:none）、`.imm-overlay.imm-short`（450ms 淡入）、`.imm-overlay.imm-legacy`（legacy 回退自绘深空背景）、`.tv-visually-hidden`/`.imm-a11y-list`/`.imm-a11y-item`（无障碍键盘列表）、`.imm-left.reveal/.shown`（左列 60ms 交错浮现）、`.imm-labels.pending/.shown`（标签交错淡入）。未改动已有规则。 |
| `src/viewer_static/motion.js` | 3 处最小修复（详见下）。未重写时间线/幕布/透镜主体。 |
| `tests/js-motion-test.mjs` | 第 1 节物理引擎断言 → 兼容桩语义；第 3 节旧彩色转场断言 → legacy 300ms 生命周期；第 4 节默认值断言 1800/1400 → 1400/1100；自动档升降级断言删除（Node 无 3D 采样）。 |
| `tests/js-detail-test.mjs` | mock THREE 补 RenderTarget/PlaneGeometry/Vector2/Mesh/OrthographicCamera；2d stub 补幕布绘制方法；第 7 节按 cinema=off/short/full 三路径 + Esc 取消 + 快进重写；第 8 节 canvas 插回改在 full 换场后验证。 |
| `tests/jsdom-stub.mjs` | El 补 `hasAttribute`（setInert 依赖）。 |
| `experiments/galaxy3d-platform-2026-11-15/progress.md` | 追加阶段③恢复轮实际状态。 |

## 二、发现并修复的真实缺陷（均为阶段③中断遗留，最小修复）

1. **doSwap 重复构建**：short 路径 `enterShort3D` 已创建 overlay 并搬入 canvas，`finishShort→doSwap` 原先无条件 `buildDetailOverlay3D` + `mountDetailCanvas`，导致第二个 overlay（旧引用类状态丢失）与 canvas 插回锚点错乱。修复：`if (!overlay)` / `map.canvas.parentNode !== detailStage` 幂等守卫。full 路径行为不变（overlay 为 null 时正常构建）。
2. **Esc 未换场取消漏清理**：`cancelEnter` 未换场分支移除了幕布但没移除 `body.imm-lock` 与 inert（此时无 overlay 可经 removeOverlay 清理），违反规格验收 8「不残留遮罩/inert」。修复：补 `setInert(false)` + `classList.remove("imm-lock")`。
3. **setCollapse/finishCinematic 顺序**：cancelEnter 原先先 `finishCinematic`（内含 cancelLoop）再 `setCollapse(0)`（内部 `_ensureLoop` 又重启渲染循环）。修复：交换顺序（先归零坍缩，再还原相机并 cancelLoop）。注意：总览渲染循环本身是常态常驻（页面仍显示银河），Esc 取消后恢复总览循环是正确行为，不是泄漏。
4. **加载失败错误被吞**：role 视图沉浸模式把 role 数据加载错误转交 `TV.motion.onRoleError`，而该函数是空实现（注释说由 role 视图展示，但视图实际转交了）。修复：`onRoleError` 在 overlay 内容区顶部插入 `.error-line`（与 app.js showErrorLine 同构）；role.js 视图行为未改。

## 三、CSS 与 JS 的浮现协作机制（关键接线说明）

- 静态路径（cinema=off / reduced / legacy）：不添加 `pending`/`reveal`，标签与左列默认可见——阶段②「直接切换」行为不变。
- 电影/short 路径：`doSwap` 给 `.imm-labels` 加 `pending`（初始透明）；1180 的 `revealContent` 给 `.imm-left` 加 `reveal→shown`（60ms 交错）并给 labels 加 `shown`（inline transitionDelay 40ms/颗交错）。
- `.imm-overlay.imm-detail .imm-content > *` 阶段②规则保留（强制可见）：详情内容子块随左列 dataPanel 整体浮现，内部不再单独交错——与 JS `staggerChildren` 对 content 的 delay 设置并存但无视觉冲突（保守假设，已记录）。

## 四、测试与验证（本轮实测）

- 四个测试全部 exit 0：bootstrap / channel / motion / detail（输出存 recovery-2026-11-16/）。
- `node --check` motion.js / starmap.js / starmap-legacy.js 通过。
- 测试 stderr 的 `window.THREE 未加载…回退 SVG` 为 stub 环境预期诊断（vendor 实际在 `src/viewer_static/vendor/three.min.js`，依赖图第 11 条三态回退）。
- detail 测试新增覆盖：full 时间线 enter 挂幕布（aria-hidden、1200px 宽）→ 1100ms 处 overlay 已建/canvas 已入 stage/labels pending → 1600ms 处 busy 释放/幕布移除/标题聚焦/labels.shown/content.shown/perf.enter finished（nodes=6、renderer=photon-curtain）→ exit 全清理；Esc 中途取消（canvas 未搬走、锁页/inert 还原、aborted 记录、长推进转场不复活）；pointerdown 快进 150ms 直达终态；short 450ms（perf.short finished）；off 静态语义保留。

## 五、保守假设与口径

1. **标签浮现由 pending/shown 类驱动**（本轮新增），`updateDetailLabels` 的 inline `display:none` 控制照旧，二者正交。
2. **perf.transitionResults.exit** 在当前代码中不存在赋值路径（阶段⑤反向时间线未实现）——legacy 路径断言 enter/exit 均为 null（不伪采样）；3D 主路径仅 enter（mode=enter/short）。
3. **`.imm-short.cin-fade-out` 未新增**：short 退出走静态返回（exitDetail3D），规格反向淡出属阶段⑤。
4. **自动档升降级**（adaptAutoTier）逻辑保留但 Node 中无法驱动（需真实 3D 转场采样）；真实升降级由浏览器采样覆盖，待外部核对。
5. 幕布逐帧绘制的视觉正确性（光环 2px 恒定、不对称亮度、透镜克制度、纯 #03040a 衔接）属 Canvas/WebGL 真实渲染，stub 只验证调用链不冒充视觉通过。

## 六、未完成项（保留中断/待办状态）

- **阶段③完整验收**：规格十六 3/4/5/8/9/10 条（逐帧截图、光环单调、白/黑背景吞没、打断矩阵、p95、连续 20 次 dispose）待外部真实浏览器核对。
- **阶段④**：角色间跳转（travelMs 520、贝塞尔滑行、弹簧趋向、数据文本模糊过渡、面包屑、立即终态）——`onDetailNeighbor` 现为直接切换（阶段④在此扩展）。
- **阶段⑤**：退出真正反向（当前 `exitDetail3D` 为静态返回，已在代码注释标明）。
- **阶段⑥**：首 90 帧实测定档、运行时 context-loss 动态回退、完整 dispose 审计、无障碍逐项核对（进度表预置待办不变）。
- 阶段②遗留口径继续有效：count/round 字段冻结 edges 无、走聚合；`detailDelaysTimer`（clearRevealDelays 2600ms）已接线。

## 七、给外部核对的入口

- 页面：本机 127.0.0.1:8767 只读查看器（`/` 首页星图点击任意星 → full 幕布进入；面板「电影转场」可切 short/off、调 enter/exit/光环强度）。
- 快速逻辑复核：`node tests/js-detail-test.mjs`（3D 时间线）与 `node tests/js-motion-test.mjs`（回退生命周期）。
- Git：未 commit/push（本轮禁止）；改动文件见上表。

## 八、第二轮（2026-11-16，外部核对意见落实）

1. **总览 a11yList 键盘焦点修复**（motion.js）：mountDetailCanvas 挂起（`hidden` + 保存原状态，防重入）、unmountDetailCanvas 精确恢复（Esc 未换场 no-op）；dialog 内总览列表不再是 Tab 落点，邻居列表单独可达。测试按「tabStops 不含总览列表项 + 邻居项可达」断言，弃用「选第二个列表」掩盖式定位。
2. **stub getAttribute 语义修复**：不存在属性返回 `null`（原 `undefined` 使恢复判定失真，r2 轮 7 处失败的根因；r2 存档保留）。
3. **测试存档规范**：逐轮独立文件名，UTF-8 原始 stdout/stderr 分存 + exit 码文件（recovery-2026-11-16/test-{suite}-r{2,3}.{out,err,exit}）；r3 全部 exit 0。
4. **8767 实况**：监听为昨晚既有 python pid 22704（trace_viewer 每请求读磁盘，已服务本轮最新文件）；HTTP 字节级探测 9 项资源/API 全 200 无乱码；未杀未重启，未 commit/push。

## 九、第三轮（2026-11-17，外部浏览器核对意见 A–F 落实）

1. **A 坍缩只作用被点星**（starmap.js ROLE_VERT）：`pressK/collapseK` 用 `mix(…, aFocus)`，增亮 `×aFocus`——其他星不再一起坍缩/压扁。
2. **B Tab 焦点真实语义**（motion.js + jsdom-stub）：`keyHandler` 改 `document.activeElement`；`isTabFocusable` 排除 hidden/inert/disabled/负 tabindex，含 summary/a[href]/select 等；stub `focus()` 更新 `document.activeElement` + 新增 `blur()`。
3. **C 点径钳制单位**（starmap.js）：`raw=px*6.5` 先钳到 `uMaxPointPx` 再仅×一次 DPR；能量补偿 `mix(1.0, energyDim, coc)` 只对离焦背景（焦内主星/邻居不压暗）；core 改 `1.0-smoothstep` 升序。
4. **D 面板进入失效**（app.js + motion.js）：确定根因是 `setOverviewMap` 放 onSelect 内（首点前无 map），非 `_nodes` 缺失——3D map 的 `_nodes` 确实存在（starmap.js:757 `_makeNodeProxy` 兼容节点）。`setOverviewMap` 移到 map 创建后；`mapHasRole` 按实际结构核验（优先 `_nodeIndex`，回退 `_nodes`/network，保留合法兼容接口）。
5. **E 面板 pointerdown**（motion.js）：`onEnterPointerDown` 排除 `debugPanel.contains(target)`，点面板按钮不误触发快进。
6. **F seek 终帧与时间单调 + 冻结链路补强**（motion.js + starmap.js）：`debugSeek(1400)` 先 `driveEnter(tl.total)` 再 `tlFinish`；加 `prevS` 拒绝回拨；冻结补强三处——`_ensureLoop` 的 `cb` 检查 `self._frozen`（已排队帧不再推进/续排）、`_tick` 开头 `if (this._frozen) return`（模拟/动态/相机一律不推进，杜绝「时间静止画面仍动」）、`renderOnce` 先 `if (this._cam.dirty) this._applyCamera()`（冻结时相机矩阵及时更新，避免位姿滞后）。

### 调试验收面板（仅显式 URL `?imm-debug=cinema` 开启，默认不存在）
- 面板：右下 fixed（z-index 520，class `tv-imm-debug`），进入/暂停/继续/10 个规格 ms 按钮（0/200/400/600/800/940/980/1020/1200/1400）/白底 #fff/深底 #111/还原底色/状态行（时间/环半径/厚度/强度/换场状态），标注「调试采样不作性能结果」。
- 复用真实 enter/driveEnter/幕布/相机/渲染链：暂停冻结时间与星空动态（`setFrozen` + `renderOnce` 单帧渲染），推进按规格 ms 驱动同一状态机；1400 详情终态并解除冻结；Esc/普通快进/short/off 不受影响；Tab 遍历环回。
- 操作步骤：打开 `http://127.0.0.1:8767/?imm-debug=cinema` → 面板「进入转场」（默认 role-01，可改）→ 自动暂停在 s=0 → 逐点 ms 按钮推进 → 白/深底检查全视窗覆盖 → 1400 完成 → Esc 退出。

### 测试与存档（recovery-2026-11-17/test-{suite}-r4.{out,err,exit}）
- 重写 `tests/js-debugpanel-test.mjs`（默认无面板 + 显式 URL 全链路 + A–F 源码守卫）。
- bootstrap/channel/motion/detail/debugpanel 5 测试全部 exit 0。
- 未验证项：背景大亮斑与总览过暗的**视觉复验**、光环 2px 恒定厚度/透镜克制度/打断矩阵/p95 等规格十六验收项，留外部真实浏览器核对（本轮为 Node/stub 逻辑基准）。未 commit/push。

## 十、第三轮补充（2026-11-17，真实逐帧新发现 1–3）

1. **黑色横线（光丝遮星）**（starmap.js）：`_filMat`/`_filHoverMat`/`_detailNeighborMat` 加 `blending: THREE.AdditiveBlending`——`_setFilamentFade`/`_buildNeighborLines` 淡出与筛选隐藏时 RGB=0 即不发光、不遮星；保留真实 edges/1 device px/筛选隐藏/hover 渐亮。
2. **银河压成水平线（相机跳变 + 仰角贴盘）**（starmap.js `applyCinematic`）：`cam.tx/ty/tz = lerp(s.tx/ty/tz, star, p)`（target 连续，world 起点连续）；`elFinal = DETAIL.camElDeg * π/180`（详情俯视 6° 不贴盘）；`el = lerp(s.el, elFinal, p)`——沿弧飞近距星 9、lookAt 星、保留可读旋臂/连续景深、不制造强旋涡。
3. **debugSeek(1400) 状态行 + CSS 过渡墙钟**（motion.js）：`debugUpdateStatus` 加完成态「s=1400ms | 已完成 | 已解除冻结」；`debugSeek` 1400 分支 `tlFinish` 后刷新。CSS 文字过渡为墙钟推进、未用 WAAPI 锁时——面板标注「几何/幕布定时；CSS 文字过渡未严格锁时（墙钟推进）」，调试 1200 截图**不得冒充精确文字动画进度**。

### 测试与存档（recovery-2026-11-17/test-{suite}-r6.{out,err,exit}）
- debugpanel 补 3 组 guard（AdditiveBlending×3、相机 target 连续 + 仰角 6°、debugSeek 完成态 + CSS 过渡标注）+ seek 1400 完成态断言。
- 全量 5 测试全部 exit 0（r6；r4/r5 保留前轮）。未 commit/push。

## 十一、第四轮（2026-11-17，r6 真实复验仍失败：黑网线仍遮星、银河仍压成带）

1. **透明画布 alpha 根因**（starmap.js）：renderer `alpha:true + clearAlpha 0`，LineBasicMaterial 默认 AdditiveBlending 的 alpha 因子 fallback `(SrcAlpha, One)`，RGB=0 时仍写 alpha=1 → 黑线。新增 `additiveNoAlpha(mat)`：`CustomBlending` + RGB `(SrcAlpha, One, Add)` + alpha 显式 `(Zero, One, Add)` 保持 framebuffer alpha 不变；三组线材质统一调用。零强度线既不加 RGB 也不遮底，正常发光只叠 RGB，透明背景合成正确。
2. **applyCinematic 真实 world 连续**（starmap.js）：savedCam 球坐标反算 world P → 以被点星为固定 target 反解起始球坐标 `(az,el,dist)`，p0 world 精确等于 P（无跳变）；球面弧飞到距星 9 / 方位 +14°、俯仰保持总览可读 24°（非详情 6°）；`cam.tx/ty/tz=star` 始终 lookAt 被点星；终点存 `this._flyEnd` 供⑤逆用。无需挪星/改数据。
3. **光丝原始 s 独立淡出**（starmap.js + motion.js）：`applyCinematic` 增第 4 参数 `sMs`，`fadeF = 1 - clamp(sMs/GALAXY.filamentFadeMs)`（`filamentFadeMs:300`）；driveEnter 传真实 s、driveShort 传真实 t，与镜头缓动解耦。

### 测试与存档（recovery-2026-11-17/test-{suite}-r7.{out,err,exit}）
- debugpanel 补 guard：additiveNoAlpha×3 + alpha Zero/One、applyCinematic world 起点反解 + 终点俯仰 24° + 固定 target + flyEnd、光丝 0–300ms 原始 s。
- detail 补数值验证：p0 world 精确等于 savedCam world（无跳变）、p1 dist=9/el=24°/lookAt 被点星、flyEnd dist=9、光丝 0ms 满亮度/300ms 归零。
- 全量 5 测试全部 exit 0（r7；r4/r5/r6 保留前轮）。**待外部浏览器复拍确认**：黑线消除、银河不再压平（本轮为 Node/stub 逻辑基准，非视觉通过）。未 commit/push。
