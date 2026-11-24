# 3D 银河整体改版 — 六阶段进度（progress.md）

> 规格索引：task-spec.txt（与用户上传字节一致）。依赖与假设：dependency-map.md。
> 口径：性能以真实 rAF 实测为准，未验证达标不宣称；自动验证与真实设备/审美手感验收分开；区分方向决定（外部）、DeepWorks 执行与外部只读核对。

## 阶段总览

| 阶段 | 内容 | 状态 |
|---|---|---|
| ① | 银河总览 + 导航 + 本地固定版本 Three.js + 旧 SVG 不可变备份/自动回退 | ✅ 阶段①完成（见下） |
| ② | 详情场景静态版（无转场，直接切换）+ 总览可读性修正 | ✅ 本轮完成（详见下） |
| ③ | 进入转场与黑洞幕布（光子环+引力透镜，替换旧时间线） | ✅ 代码实施+恢复闭环完成（2026-11-16，待外部核对；详见下） |
| ④ | 角色间跳转（travelMs、面包屑、骨架过渡） | ✅ 本轮完成（2026-11-17，详见下） |
| ⑤ | 退出（真正反向） | ✅ 本轮完成（2026-11-17，详见下；真实浏览器视觉/性能待外部核对） |
| ⑥ | 降级、减少动态、性能（首 90 帧实测定档/adaptAutoTier）、回退（动态 context-loss、dispose 审计） | 待推进 |

阶段⑥预置待办（阶段①已埋好挂钩，**未完成、未宣称**）：
- 首 90 帧校准样本实测初始档（当前 autoTier 冷启动低档；校准计数 `_calibRemaining` 已就位）；
- 运行时 WebGL 上下文丢失的动态回退（当前仅暂停渲染并提示刷新）；
- 完整 dispose 审计（geometries/textures/RenderTarget 连续进出 20 次回到初值）；
- 无障碍隐藏列表（roving tabindex）与 aria-hidden 语义完善；
- reduced-motion 下 3D 全禁动效的逐项核对。

## 阶段① 实际状态（2026-11-15）

### 已完成
1. 规格原样归档（task-spec.txt，与上传文件 SHA256 一致）；dependency-map 与本文档建立。
2. Three.js r128 本地化：`src/viewer_static/vendor/three.min.js`（603445 字节，SHA256 9274BBCE…，MIT，固定版本），运行时零 CDN、零 examples/jsm。
3. 旧 starmap.js 字节不变改名为 `starmap-legacy.js`（SHA256 与原文件一致）。
4. `starmap.js` 重写为 3D 银河总览：固定种子三旋臂银河（18% 中心隆起、盘随半径变薄）、角色数据星（CSS 变量票色、m 相对大小、±8% 闪烁、hover 提亮 25%+四向光芒）、星尘三档（9000/5200/2200，±15% 闪烁）、星云 6/3 片（256² fbm，仅靛蓝/灰青，alpha≤0.05）、光丝（唯一边二次贝塞尔 24 段、总览 alpha 0.07、hover 0.85、任一端淡化即不画）。
5. 导航：拖动轨道旋转（仰角 ±80°）、惯性指数衰减（≈1s，无过冲）、滚轮指数 dolly（140ms）、右键/Shift 平移（限银河半径）、双击 700ms 复位、空闲 4s 自转 0.6°/s 交互即停、单击/拖动区分（<6px 且 <250ms）、屏幕空间拾取（max(14px, 星屏径+6px)）、键盘（方向键/±/Home）、真实时间帧率节流（交互/转场/采样/首 90 帧 60fps，空闲 30fps）。
6. 自动回退：无 `window.THREE`/WebGL 创建失败 → 包装旧 SVG 实现：禁用旧物理拖动（_dragTo/_endDrag 覆盖）与旧转场（motion.setLegacyFallback → enter/exit 均 300ms 淡入淡出），隐藏「布局（拖动）」面板组。
7. 兼容接线：index.html 脚本顺序、trace_viewer.py 白名单、style.css 新色板背景+3D 样式、app.js 图例文案、motion.js legacyFallback + tier mid。
8. 面板：删除「布局（拖动）」组，新增「3D 银河」状态组，电影转场/性能采样保留（旧参数语义，文案已标注阶段③更新）。

### 已修复的外部核对缺陷（本阶段第三轮）
1. **真实页面回退排查（vendor 路径）**：外部实测 8767 显示旧 SVG 回退。当前唯一 vendor 位置已统一为 `src/viewer_static/vendor/three.min.js`（与 `STATIC_DIR`/白名单读取路径一致，根目录无残留）；curl 实测 `/vendor/three.min.js` 返回 200、603445 字节、SHA256 与本地一致，返回体为 Three.js r128 UMD JS。严格白名单保持（固定键字典精确匹配，无任意目录开放）。
2. **工厂可诊断（不吞错误）**：`TV.StarMap.create` 区分「无 window.THREE」「构造异常（按消息区分设备 WebGL 不可用 vs 代码异常）」并输出 console.warn/error + 页面可见 `.map-fallback-note`（含原因）；成功路径写 `container.dataset.renderMode="three3d"`，回退写 `legacy-fallback`；「3D 银河」面板组显示「渲染模式：3D 银河（WebGL）」，供一眼确认 canvas 银河而非 SVG 回退。
3. **防御补丁**：`_applyHighlight` 在 render 之前被调用时安全忽略（原会读未初始化的 `_nodeIndex`）。
4. **mock-THREE 冒烟**（`.deepworks/tmp/mock-three-check.mjs`，非交付物）：在 Node 中以最小 THREE 桩跑通 3D 构造→渲染→筛选淡化（任一端淡化边不画）→生命周期（setSelected/prepareCinematic/applyCinematic/finishCinematic/_tick/destroy）全链路，无 JS 层异常；真实 WebGL/shader 仍留外部真实浏览器验证。

### 检查与验证（本轮实测）
- 测试全绿：Python `unittest` 130 OK；`node tests/js-bootstrap-test.mjs`、`js-channel-test.mjs`、`js-motion-test.mjs` 全过（js-motion 第 2 节为回退禁用语义、第 3 节旧转场逻辑保留验证）。
- `node --check` 三个 JS 语法通过；mock-THREE 冒烟 MOCK3D ALL OK。
- 查看器 127.0.0.1:8767 隐藏后台运行：`/`、`/starmap.js`（含新实现）、`/starmap-legacy.js`、`/vendor/three.min.js`（200、603445 字节、哈希一致）、`/api/network` 全部 200。
- git status：改动 9 个既有文件 + 3 个新增项，与计划一致；未 commit/push（本轮禁止）。

### 失败/受限
- 无测试失败。
- **真实设备视觉与性能未实测**（本环境不做浏览器截图/真机操作）：旋臂/隆起的肉眼观感、拖动手感、60/30fps 帧率、1080p 中档 p95 等标注待验证，由外部在真实浏览器核对。
- 旧转场（含彩色吸积盘光环）在 3D 主路径仍运行——阶段③前为既定过渡状态，非缺陷。

## 阶段② 实际状态（2026-11-15）

### 已完成
1. **详情场景静态版（3D 主路径，直接切换）**：`starmap.js` 新增 `enterDetail/exitDetail`——邻居按真实该轮 edges 双向聚合（outgoing/incoming/count，条数来自实际记录、无 count/round 字段时如实计数，禁止造数），斐波那契球面偏向屏幕右半球 + 半径 `lerp(11,5,强度归一化)`，UI 安全区径向避让，`setViewOffset` 让被点星投影对齐槽位（resize 重测），非邻居远景虚化（alpha≈0.25 + 景深），Lissajous 微动（0.5–1.1 单位 / 7–13s，reduced 全停），流光（`min(条数,3)` 光点 / 2.4s 段，仅高/中档），邻居点击直接切换。
2. **motion.js 静态详情**：`enter/exit` 分派——map 带 `enterDetail` 且非 legacy 回退 → 静态详情（`enterDetail3D/exitDetail3D`）；否则保留旧 legacy 300ms 淡入淡出 + 旧电影时间线（dead path）。全屏 overlay（`.imm-stage` canvas 舞台 + `.imm-labels` 标签层 + `.imm-left` 左列），canvas 搬入/搬回 + resize，左列（返回胶囊按钮/槽位/标题 `TV.roleTitle`/玻璃数据面板 `TV.views.role.render(imm:true)`），邻居 DOM 标签（前 12 名字+连线标签，>12 悬停出名字），数据仍由 `TV.views.role.render` 渲染、卡片/返回/异步 token 与 ctx 作废仍有效。
3. **生命周期保留**：busy/active/exiting/gen/token/Esc/popstate/inert/focus/body.imm-lock/history.pushState/visibilitychange/reduced 全部维持；Esc 安全退出、文字不加 blur。
4. **可读性修正（外部核对反馈）**：数据星核心增大（roleCoreR 0.42 + shader coreR 0.20 + 核心 alpha 1.0），A/B 票色增强对比（A `#eaf0fb` 冷白 / B `#5f9dff` 饱和蓝，保持取 CSS 变量），星尘更暗更小（0.6–1.6px / 0.06–0.30），旋臂角向噪声 ×0.72 凝聚——未把整屏提亮或过曝。
5. **测试**：新增 `tests/js-detail-test.mjs`（mock-THREE 详情全链路：聚合/排布/setViewOffset/微动/流光/exit 恢复/motion 静态详情）；`js-motion-test` 第 3 节注释更新。

### 检查与验证（本轮实测，stdout/stderr/exit 存 `.deepworks/tmp/stage2/`）
- 测试全绿：`js-bootstrap` / `js-channel` / `js-motion` / `js-detail` 全部 exit 0；Python `unittest` 130 OK；`node --check` 通过。
- 真实数据聚合：双向 3 条 / 单向出 2 / 单向入 1 → 邻居按 count 降序，条数可追溯 network.edges。
- git status：改动 starmap.js / motion.js / style.css / js-motion-test + 新增 js-detail-test；未 commit/push（本轮禁止）。

### 只读核对补充（阶段②完成前处理）
1. **setViewOffset 符号修正**：原 `offset=(sx−w/2, sy−h/2)` 反向，改为 `(w/2−sx, h/2−sy)`（Three r128 正 offset 使投影往负方向移）；真实 Three 投影验证误差≈0（`verify-viewoffset.mjs`，1745×982/800×600 多槽位）。
2. **count/round 优先**：`_aggregateNeighbors` 按规格——edge 带 count/round 字段优先，缺失才聚合记录 / 取 network.t；当前冻结 edges 无此字段，走聚合不编造。
3. **冻结 trace 基准核对**：seed=2、t=10、role-01 在 beta0/beta1 均仅 1 名邻居 `role-74`（`role-01→role-74`，outgoing=1/incoming=0/count=1），t0 无 edges → 无邻居；JS 端端到端验证通过（`verify-detail-real-data.mjs`）。
4. **canvas DOM 次序还原**：退出后 canvas 原被 `appendChild` 到面板末尾；改为进入保存 `nextSibling`、退出/cleanup `insertBefore` 精确插回；测试覆盖连续进出 + resize 取消（`js-detail-test` 第 8 节）。

### 失败/受限
- 无测试失败。
- **真实设备视觉与性能未实测**（本环境不做浏览器截图/真机操作）：详情构图观感（`DETAIL.camDist=26`、邻居半径、槽位对齐、旋臂可读性改善）、邻居安全区真实屏幕投影下的径向避让、1080p 中档 p95、真实 WebGL/shader 编译——均待外部真实浏览器核对。
- 阶段①历史缺陷（编辑超时、vendor 503、`_applyHighlight` 初始化错误、启动工具长时间不返回）已据真实证据补入阶段①记录，非「用户确认/无失败」。

### 规格矛盾保守记录（用户已裁决口径沿用）
- 被点星「投影中心对齐槽位」与「持续微动」并存 → 实现为「setViewOffset 让被点星基准位置对齐槽位，微动是围绕基准的小幅 Lissajous 呼吸（0.5 单位）」，resize 重测。
- 文字清晰优先，不给 blur。

### 下一步（阶段③，待下一条指令推进）
- 进入转场与黑洞幕布：第七节时间线（press/fly/collapse/hole/hold/reveal）、光子环（2px 恒定厚度 #fff3dc + 不对称亮度 + 辉光）、引力透镜（离屏 + 全屏着色器），替换 legacy 分支保留的旧彩色吸积盘时间线；集中 CINEMA 参数（enterMs 1400 / exitMs 1100 等）与新增滑杆（travelMs/光丝强度/转场模式）。

## 阶段③ 实际状态（2026-11-16，中断恢复轮）

### 已完成（恢复最小闭环）
1. **补齐阶段③缺失 CSS**（style.css 末尾新增区段）：
   - `.imm-curtain`：全视窗幕布 fixed canvas 图层（z-index 400 > overlay 200，pointer-events none，位置/层级由 CSS 承担，幕布内容由 motion.js 逐帧矢量绘制）；
   - `.imm-overlay.imm-short`：简短模式 450ms 淡入（cin-on 双 rAF 触发）；
   - `.imm-overlay.imm-legacy`：legacy 回退 overlay 自绘深空背景（与详情最深背景同源，无 3D canvas 承担时不透白底）；
   - `.tv-visually-hidden` / `.imm-a11y-list` / `.imm-a11y-item`：无障碍键盘列表（roving tabindex，视觉隐藏、键盘可达）；
   - `.imm-left.reveal/.shown`：1180 起左列 60ms 交错浮现（opacity+12px 位移，不给文字 blur）；
   - `.imm-labels.pending/.shown`：邻居/连线标签交错淡入（仅电影/short 路径 pending，静态路径不受影响）。
2. **motion.js 最小接线与真实缺陷修复**（不大面积重写）：
   - `doSwap` 幂等：short 路径 enterShort3D 已建 overlay 并搬入 canvas，finishShort→doSwap 原先会重复构建（真实 bug，导致旧 overlay 残留/类状态丢失）——改为 `if (!overlay)` / `canvas.parentNode !== detailStage` 才执行；
   - `cancelEnter`（Esc 未换场取消）补 `setInert(false)` + `imm-lock` 移除（原先不残留清理，违反验收 8「不残留遮罩/inert」）；
   - `onRoleError` 空实现 → 在 overlay 内容区顶部渲染 `.error-line`（role 视图沉浸模式下把错误转交此处而此函数为空，错误被吞的真实缺陷；role.js 视图行为未改）。
3. **测试适配（按新语义替换旧断言，旧断言已随主实现删除并注明）**：
   - `tests/js-motion-test.mjs`：第 1 节物理引擎断言 → 兼容桩语义（规格三：物理已删，桩不做物理计算）；第 3 节旧彩色转场/预栅格化/景深分层断言 → legacy 300ms 淡入淡出生命周期（防重入/imm-legacy 类/无幕布与旧元素/inert/Tab/卡片路由/退出还原/焦点/不伪采样 perf/popstate/Esc/失败返回/切页清理/stale/replay/reduced）；第 4 节 resetParams 默认值断言更新为新默认 1400/1100；自动档升降级断言删除（legacy 路径无 3D 采样，升降级逻辑留真实 3D 采样驱动）；
   - `tests/js-detail-test.mjs`：mock THREE 补 WebGLRenderTarget/PlaneGeometry/Vector2/Mesh/OrthographicCamera 与 renderer.setRenderTarget（引力透镜链路）；canvas 2d stub 补幕布逐帧绘制所需方法；第 7 节按阶段③时间线重写（cinema=off 静态直接切换语义保留 + short 450ms 无黑洞 + full 电影幕布：enter 即挂幕布→940–1020 全黑换场→pending 标签→1400 终态 busy 释放/幕布移除/标题聚焦/labels.shown/content.shown/perf enter finished(nodes=6, renderer=photon-curtain)→exit 清理；Esc 中途取消立即清理且转场不复活；进入中 pointerdown 快进 150ms 到终态）；第 8 节 canvas 精确插回改在 full 时间线换场后验证；
   - `tests/jsdom-stub.mjs`：El 补 `hasAttribute`（setInert 需要，此前 stub 缺失；channel 测试因 body.children 只有 overlay 被 skip 而未暴露）。
4. `node --check` motion.js/starmap.js/starmap-legacy.js 全部通过。

### 检查与验证（本轮实测，stdout/stderr/exit 存 recovery-2026-11-16/）
- `js-bootstrap-test` / `js-channel-test` / `js-motion-test` / `js-detail-test` 全部 exit 0（stderr 的 `window.THREE 未加载…回退 SVG` 为测试环境 stub 不提供 /vendor/three.min.js 的预期诊断，实际 vendor 位于 src/viewer_static/vendor/three.min.js）。
- detail 测试覆盖：邻居聚合/排布/setViewOffset/微动/流光/exit 恢复（阶段②语义不变）+ 三种 cinema 进入路径 + Esc 取消 + 快进 + canvas 插回。
- 未做浏览器视觉/性能实测：幕布揭开观感、光环 2px 恒定厚度、透镜克制度、进入时间线逐帧截图（验收 3/4/5）等标注待外部真实浏览器核对；本轮结论仅为 Node/stub 逻辑基准。

### 失败/遗留
- 无测试失败（恢复轮内）。
- 阶段③完整验收（规格十六 3/4/5/8/9/10 条的真实浏览器逐帧/打断/性能核对）待外部核对，本轮逻辑检查不冒充视觉/性能通过。
- 积分中断遗留说明：中断前 motion.js/starmap.js 主体已写入但未验证；本轮补 CSS/测试适配/交接即恢复闭环，未重写已落盘代码主体。

### 下一步（阶段④，待下一条指令推进）
- 角色间跳转：travelMs 520、贝塞尔弧线滑行、临界阻尼弹簧趋向新邻居、数据文本模糊过渡（0–240 出 / 260–560 入）、面包屑 5 个、跳转中点击/按键立即终态、连线/标签/邻居点击触发。

## 阶段③ 附加修复轮（2026-11-16 第二轮，外部核对意见落实）

### 修复：总览无障碍列表随 canvas 进入 dialog 的键盘焦点缺陷
- 真实缺陷：`a11yList` 是 `.starmap-canvas` 子元素，`mountDetailCanvas` 把整个 canvas 搬入 dialog 后，列表内 roving tabindex 的 `tabindex="0"` 按钮随之成为 dialog 可 Tab 落点（键盘焦点错误；旧测试用「选最后一个列表」掩盖）。
- motion.js 修复：`suspendOverviewA11y`（mountDetailCanvas 开头置 `hidden`，保存原状态 `a11yHiddenSaved`，防重入）+ `restoreOverviewA11y`（unmountDetailCanvas 搬回后精确恢复；Esc 未换场未挂起则 no-op）。starmap.js/role.js 未改。
- 测试：js-detail-test.mjs 补 `tabStops`（BUTTON/tabindex=0，hidden 子树跳过）与 `a11yRecovered` helper；7a/7b/7c/7d/7e/第 8 节共补 9 处断言：dialog 内总览列表 hidden 且 tabStops 不含其任何 item、邻居列表项全部可达（按「未 hidden 的列表」定位，不再选第二个）；退出/取消后 hidden 恢复 + roving 聚焦项 tabindex=0。
- stub 缺陷修复：jsdom-stub `getAttribute` 不存在的属性返回 `undefined` → 对齐 DOM 语义改返回 `null`（否则 `=== null` 恢复判定与 tabStops 全部失真；已确认无测试依赖旧行为）。
- 实测：r2 轮 7 处失败（stub undefined 根因暴露）→ r2 存档保留不覆盖；修复后 r3 轮 bootstrap/channel/motion/detail 全部 exit 0。存档：recovery-2026-11-16/test-{suite}-r{2,3}.{out,err,exit}（UTF-8 原始 stdout/stderr 分存 + exit 码）。

### 8767 查看器实况（2026-11-16 第二轮）
- 监听进程为昨晚（11-15 22:32）既有 python pid 22704（`python -m src.trace_viewer`，每请求读磁盘），非本轮启动；因其已服务最新磁盘内容且端口唯一，未杀未重启（无授权杀外部进程）。
- HTTP 实测（字节级 UTF-8 校验，node 探测）：`/` 200、`/motion.js` 200（含本轮 a11yHiddenSaved 补丁）、`/style.css` 200（含 imm-curtain）、`/starmap.js`、`/vendor/three.min.js`（603445 字节）、`/app.js`、`/starmap-legacy.js`、`/api/overview`、`/api/network?seed=2&beta=0&t=10`、`/api/provenance` 全部 200 且无 U+FFFD 乱码；`/api/seed` 缺参数 400 属预期。

## 阶段③ 第三轮（2026-11-17，外部浏览器核对意见 A–F 落实）

### A. 坍缩/按压只作用被点星
- 根因：ROLE_VERT 的 `press`（uPressF）、`(1.0 - uCollapse)`、坍缩增亮 `(1.0 + 1.2*uCollapse)` 都是全局 uniform，对所有星生效，导致转场时全部星一起坍缩/压扁。
- 修复：`pressK = mix(1.0, press, aFocus)`、`collapseK = mix(1.0, (1.0-uCollapse), aFocus)`、增亮 `(1.0 + 1.2*uCollapse*aFocus)`——仅 aFocus=1 的被点星缩放/坍缩/增亮，邻居/背景保持原位（规格第七节「被点星坍缩」）。

### B. 详情 Tab 循环焦点修复（真实 DOM 语义）
- 根因：`keyHandler` 用 `document._lastFocus`（仅 stub 有），真实浏览器里恒 -1 → Tab 每次从返回按钮重新开始，无法遍历。
- 修复：改用 `document.activeElement`；新增 `isTabFocusable` 正确排除 hidden 祖先/inert/disabled/负 tabindex，包含 button/input/select/textarea/summary/a[href]/[tabindex≥0]；`focusables()` 分 tag 查询（stub 兼容）+ 过滤。
- stub：`El.focus()` 同步更新 `document.activeElement`（保留 `_lastFocus` 兼容），新增 `El.blur()`，`document.activeElement` 初始 body。

### C. 点径钳制单位统一 + 焦内不压暗 + core 升序
- 根因：旧 `clamp(px, uMaxPointPx*uPixelRatio)` 后再 `×6.5*uPixelRatio` 单位混乱（px 是核心半径，未含 6.5 与 dpr）。
- 修复：`raw = px*6.5`（完整精灵 CSS 直径）→ `clampedRaw = min(raw, uMaxPointPx)`（先 CSS 钳制）→ `gl_PointSize = clampedRaw * uPixelRatio`（仅×一次 DPR）；能量补偿 `vSizeDim = mix(1.0, energyDim, coc)` 只对离焦背景（焦内主星/邻居不被背景修正压暗）。
- core：`smoothstep(coreR, coreR-0.07, d)`（降序，GLSL 未定义）改为 `1.0 - smoothstep(coreR-0.07, coreR, d)`（升序规范）。

### D. 调试面板进入按钮失效修复
- 确定根因：app.js 把 `setOverviewMap` 放在 onSelect 回调内，首次点击前 `debugOverviewMap` 为 null，面板「进入」点击无反应（与 `_nodes` 无关——3D map 的 `_nodes` 确实存在，由 starmap.js:757 `_makeNodeProxy` 构建兼容节点）。
- 修复：app.js `setOverviewMap(this.map)` 移到 `TV.StarMap.create` 之后（onSelect 外）；motion.js 新增 `mapHasRole` 按实际结构核验（优先 `_nodeIndex` 索引表，回退 `_nodes`/network，保留合法兼容接口），enter() 与 debug-enter 共用。

### E. 调试面板 pointerdown 不触发快进
- 修复：`onEnterPointerDown` 开头排除 `debugPanel.contains(ev.target)`，点推进/暂停按钮不再被误判为页面点击快进到终态；普通模式行为不变。

### F. debugSeek(1400) 先驱动真实终帧 + 时间只前进 + 冻结真正生效
- 修复：`debugSeek` 当 `tl.t >= tl.total` 时先 `driveEnter(tl.total)`（换场/揭开/内容浮现）再 `tlFinish()`（不跳过终态）；加 `prevS` 拒绝回拨（时间只前进）。
- 冻结链路补强（定向证据）：`_ensureLoop` 的 rAF 回调 `cb` 增加 `self._frozen` 检查（已排队帧不再推进/续排）；`_tick` 开头增加 `if (this._frozen) return`（模拟时间/动态/相机一律不推进，杜绝「显示时间静止而画面仍动」）；`renderOnce` 在 `_updateProjections` 前先 `if (this._cam.dirty) this._applyCamera()`（应用 driveEnter/applyCinematic 的 dirty 相机，避免冻结时相机矩阵未更新）。

### 测试与存档（recovery-2026-11-17/test-{suite}-r4.{out,err,exit}）
- 重写 `tests/js-debugpanel-test.mjs`：默认无面板、显式 URL 建面板、进入即冻结、逐 ms 推进（400 坍缩/600 幕布/800 单环/940 换场/980 全黑/1200 揭开）、回拨被拒、1400 详情终态（非移除 overlay）、Tab 前进+环回、setInert 例外、白/深底切换、Esc 退出。
- 全量 5 测试（bootstrap/channel/motion/detail/debugpanel）全部 exit 0。
- 遗留：背景大亮斑与总览过暗的视觉复验仍待外部真实浏览器（着色器逻辑基准已通过，非视觉通过）。

## 阶段③ 第三轮补充（2026-11-17，真实逐帧新发现 1–3）

### 1. 200ms 黑色横线（光丝淡出/筛选隐藏遮星）
- 根因：`_filMat`/`_filHoverMat`/`_detailNeighborMat` 均为 `LineBasicMaterial` NormalBlending、opacity=1，`_setFilamentFade`/`_buildNeighborLines` 只把 vertex RGB 乘 0（淡出/筛选隐藏）→ 黑色不透明线遮星（证据 stage3-white-200-2026-11-17.jpg）。
- 修复：三组线材质加 `blending: THREE.AdditiveBlending`——RGB=0（淡出/隐藏）即不发光，天然不可见；保留真实 edges/1 device px/筛选隐藏与 hover 渐亮（opacity 渐亮在加法混合下仍正常）。

### 2. 200ms 银河被压成近水平线（相机 world 跳变 + 仰角贴盘）
- 根因：`applyCinematic` 里 `cam.tx/ty/tz = star`（p=0 即把 target 从旧中心切到被点星，相机 world 位置平移跳变）；`el = lerp(s.el, elTarget*0.6, p)` 的 `elTarget = atan2(star.y - s.ty, …)` 对盘面星接近 0，仰角降到贴盘 → 银河压平。
- 修复：`cam.tx/ty/tz = lerp(s.tx/ty/tz, star, p)`（target 连续插值，world 起点连续）；`elFinal = DETAIL.camElDeg * π/180`（详情俯视 6°，不贴盘）；`el = lerp(s.el, elFinal, p)`——沿弧飞近距星 9、lookAt 星、保留可读旋臂/连续景深，不制造强旋涡。

### 3. debugSeek(1400) 状态行 + CSS 过渡墙钟
- `debugUpdateStatus` 增加完成态：`!tl.running && debugHole.swapped` 时显示「s=1400ms | 已完成 | 已解除冻结」，非残留上一时间/已暂停；`debugSeek` 1400 分支 `tlFinish` 后调 `debugUpdateStatus()`。
- CSS 文字过渡为墙钟推进，未用 WAAPI 锁时：面板新增标注「几何/幕布定时；CSS 文字过渡未严格锁时（墙钟推进）」，handoff 同步记录——调试 1200 截图不得冒充精确文字动画进度。

### 测试与存档（recovery-2026-11-17/test-{suite}-r6.{out,err,exit}）
- debugpanel 测试补 3 组 guard（线材质 AdditiveBlending×3、applyCinematic target 连续 + 仰角 6°、debugSeek 完成态 + CSS 过渡标注）+ seek 1400 状态行完成态断言。
- 全量 5 测试全部 exit 0（r6 轮次；r4/r5 保留前轮）。

## 阶段③ 第四轮（2026-11-17，r6 真实复验仍失败：黑网线仍遮星、银河仍压成带）

### 1. AdditiveBlending 不足（透明画布 alpha 根因）
- 根因：renderer `alpha:true + clearAlpha 0` 透明画布。`LineBasicMaterial` 默认 AdditiveBlending 把 alpha 因子 fallback 成 `(SrcAlpha, One)`，RGB=0（淡出/筛选隐藏）时仍把 framebuffer alpha 写成 1 → 浏览器合成黑线遮星。仅改 blending 名字不足。
- 修复：新增 `additiveNoAlpha(mat)` —— `CustomBlending` + RGB `(SrcAlpha, One, Add)` 加法发光、alpha 因子显式 `(Zero, One, Add)` 保持 framebuffer alpha 不变。三组线材质（`_filMat`/`_filHoverMat`/`_detailNeighborMat`）统一调用。零强度线既不加 RGB 也不遮底；正常发光只叠 RGB、不破坏透明背景合成。改动小且语义正确，无需重构 dim 边几何索引或逐帧切 visible。
- 对背景影响：线的 alpha 通道不再写入，透明画布合成保持正确（线叠在页面背景上发光，不再产生黑色不透明像素）。

### 2. applyCinematic 违反「始终 lookAt 被点星」+ 终点仍贴盘
- 根因：第三轮把 target 插值（target 从 savedCam 中心 lerp 到被点星）违反「始终 lookAt 被点星」；终点用详情 6° 仍偏低（银河压成带）。
- 修复（真实 world 连续方案）：由 savedCam 球坐标反算 world 相机 P，再以被点星为固定 target 反解起始球坐标 `(az, el, dist)`，使 p=0 时 world 位置精确等于 P（无跳变）；球面弧飞到距星 9 / 方位 +14°、俯仰保持总览可读 24°（非详情 6°）。`cam.tx/ty/tz = star` 固定（始终 lookAt 被点星）。飞近终点存入 `this._flyEnd`（实例级，供阶段⑤逆用）。无需挪星或改数据。

### 3. 光丝 0–300ms 应按规格原始 s 独立淡出
- 根因：`fadeF = 1 - clamp(p*(520/300))` 里 p 是已缓动 fly 进度（easeFly），200ms 时已接近 0，光丝过早淡出。
- 修复：`applyCinematic` 增加第 4 参数 `sMs`（规格原始 ms），`fadeF = 1 - clamp(sMs / GALAXY.filamentFadeMs, 0, 1)`（`filamentFadeMs: 300` 新增于 GALAXY）；motion.js `driveEnter` 传真实 s、`driveShort` 传真实 t。光丝淡出与镜头缓动解耦。

### 测试与存档（recovery-2026-11-17/test-{suite}-r7.{out,err,exit}）
- debugpanel 补 guard（additiveNoAlpha 三处 + alpha Zero/One、applyCinematic world 起点反解 + 终点俯仰 24° + 固定 target + flyEnd 保存、光丝 0–300ms 原始 s）。
- detail 补数值验证：p0 world 精确等于 savedCam world（无跳变）、p1 dist=9/el=24°/始终 lookAt 被点星、flyEnd 保存 dist=9、光丝 0ms 满亮度/300ms 归零。
- 全量 5 测试全部 exit 0（r7；r4/r5/r6 保留前轮）。

## 阶段④ 实际状态（2026-11-17，角色间滑行跳转）

### 已完成
1. **相机二次贝塞尔滑行**（`starmap.js` `travelTo/applyTravel/endTravel`）：邻居点击（星/连线/连线标签/无障碍按钮）改为 `travelMs`（默认 520ms）相机滑行——二次贝塞尔（控制点偏离旧星→新星连线 25% 长度，水平面垂直方向）、ease cubic-bezier(0.65,0,0.35,1)、终点距对方 `DETAIL.camDist`（26，见偏差 1）、始终 lookAt 目标、景深焦点同步（uFocusPos 旧星→新星、focusRange 10、bokehMax 1.6）。
2. **临界阻尼弹簧**：所有需移动角色（旧星∪旧邻居∪新星∪新邻居）用零初速临界阻尼阶跃 `x=1-(1+ωp)e^(-ωp)`（ω=6，单调无过冲）趋向新布局；新邻居排到对方周围、旧邻居回银河原位并 aNeighbor=0 变背景；终点 `endTravel` 精确落位吸收残余。
3. **文字交叉淡入淡出**（`motion.js`）：0ms 发真实 role 请求进暂存容器（`stageRoleInto` + token 防过期，骨架沿用 role.js 加载中）；旧标题/数据 0–240ms 上移 6px 淡出、新 260–560ms 淡入（`commitSwap`），面板高度固定旧测量高→测新自然高→height 240ms 过渡→安全释放，文字清晰优先不给 blur（偏差 2）。
4. **面包屑**（≤5）：`.imm-crumbs/.imm-crumb`，当前项高亮，点击同滑行回该角色；`currentRole` 与 `origin.role`（进入前快照）分离，给阶段⑤精确返回打基础。
5. **跳转中交互**：任意点击/按键（除 Esc/Tab）150ms 到终态（`fastForwardTravel`）；Esc 优先安全退出（`cancelTravel`）；不复活过期数据、不留 busy/inert/幕布/计时器。
6. **off/reduced**：off 直接切换；reduced 300ms 淡入淡出、无相机/漂移/闪烁/流光（starmap `_reducedNow` 停微动/流光）。
7. **参数与采样**：CINEMA 新增 travelMs + 滑杆「跳转时长」+ localStorage `tv.cinemaTravel`；perf 新增 travel 真实 rAF 采样（`perf.transitionResults.travel`，调试采样不作性能证据）。
8. **连线点击**：`_detailPickAt` 新增屏幕空间到线段距离 ≤10px 判定；`.imm-elabel` 连线标签 pointer-events:auto 可点。

### 偏差与保守假设（记录）
1. **终距 9（已落实，撤销原「26」偏差）**：第九节「距对方 9」为硬口径，终点与 steady `DETAIL.camDist` 均取 9。邻居半径 [5,11] 与 dist=9 量级相当并非逻辑冲突——邻居用**真实投影（含 setViewOffset 光轴偏左）反向求解**精确落位到「右侧可读区」，真实半径不缩放不伪造，不退回 26。详见第三轮复验修正。
2. **文字不加 blur**（沿用阶段②裁决）：跳转交叉淡入淡出只用 opacity + translateY(-6px)，无 blur。
3. **跳转中「任意按键」**：Esc（退出）与 Tab（焦点遍历，a11y）除外，其余按键快进到终态。
4. **reduced 跳转**：300ms 整视图淡入淡出（无相机/弹簧），不另做 240/560 分相。
5. **面板高度过渡**：固定旧测量高度（height，非 min-height 占位）→ 换入/数据回调按事件测真实新自然高 → height 240ms 过渡 → 安全释放；禁止每帧 layout，取消/退出释放。

### 外部审查补充轮（2026-11-17）
6. **修复① 相机首帧闪跳**：`travelTo` 为算 camEnd 先 `_setDetailCamera`，把真实相机暂置到终点位姿，独立渲染 rAF 可能在时间线首帧前画出终点。修复：`_travel` 建立后立即 `applyTravel(0, 0)` 恢复相机到起点，`travelTo` 返回时相机 world == 起点，无终点闪跳。
7. **修复② 起点用当前渲染位**：原 newStar 取 `_data.pos[idx]`（home）、控制点 chord 用 home 位，而点中的邻居已排版在旧详情附近。修复：lookStart/控制点 chord 改用 `posArr` 当前渲染位（含微动/旧详情排版），lookEnd 保留 target 最终 home（弹簧目标），全链路从当前可见位连续移动、无 0ms 瞬移。

### 第二轮审查补充（2026-11-17，仅阶段④）
8. **撤销「终距 26」**：见偏差第 1 条——终点与 steady detail.dist 均用 9，邻居前向锥 + 方向/深度/安全区调整保证可见（真实 seed2 β0 t10 角色 00 邻居 25/27/90 数值核验），不缩放透视不伪造数据，结束后不回弹 26。
9. **面板高度 height 过渡**：见偏差第 5 条——min-height 无法表达「新内容更高」，340ms 释放又会塌下；改固定旧高→测真实新自然高→height 240ms 过渡→安全释放，晚到 role/snapshot（`onRoleLoaded`/`onSnapshotLoaded`）触发重测，测量按事件、禁止每帧 layout、取消/退出释放。
10. **真实异步生命周期**：deferred fetch 验证「换入后（>260ms）/动画结束后（>520ms）才到」「快进后当前目标晚到仍显示」「旧角色晚到不覆盖（token+channel 双隔离）」「退出后不复活」。
11. **加载失败暂存路径**：失败信息跟随「当前目标」——换入前失败先 `pendingError` 暂存，`commitStage` 换入后补显示在可见面板；换入后失败立即显示；`renderRoleInto` 新目标清空旧失败；退出/取消释放；过期请求由 wrapCtx token + ctx 关闭双隔离。

### 第三轮真实浏览器复验修正（2026-11-17，仅阶段④）
12. **撤销「对称 fov 前向锥」错误**：r3 复验失败根因——把邻居限制到光轴 fov 半角 21° 对称锥，但 `setViewOffset` 已把光轴/主星投到屏幕 x≈31（槽位），右侧可视锥不对称且更宽；对称锥让三邻居投影落在左数据面板（x 200–410）内、右侧星座区空白。改用**真实投影反向求解**：`_pushNeighborsOutOfSafeZone` 对每个邻居解 forward 分量 t 的二次方程，使真实半径 r∈[5,11] 的邻居投影精确落在「右侧可读区」[safeRight+40, w−40]×[48, h−48]；不再用迭代/对称角度近似。
13. **测试用真实 Three 投影矩阵**：`js-travel-test.mjs` 引入 `vendor/three.min.js` 真实 `Vector3`/`PerspectiveCamera`（含 `setViewOffset`/`updateMatrixWorld`/`project`），替换原 mock 假投影；断言覆盖真实 role00 三邻居 25/27/90 + 单邻居 role01 + resize（1280×720 与 900×1000）均落右侧可读区、不落相机后。
14. **线标签避开面板**：`updateDetailLabels` 中若连线中点 x<detailSafeRight（被左面板遮），取未被遮挡的可见线段（面板右边界→邻居）中点，优先可读，不把文字压在研究数据上（偏差口径：可读优先于几何中点）。
15. **travelTo 同步槽位/视窗偏移**：跳转时更新 `_detailSlot` + `_applyDetailViewOffset`（cfg 槽位随 resize 变化），反向投影落位依赖之。

### 第四轮外部预检补充（2026-11-17，仅阶段④）
16. **微动漂移 + 名字/线标签实际尺寸计入安全余量（保守处理）**：外部预检 r4 版本发现「角色90 名字 rect y705.99..725.36 越底边、角色25 线标签 x345..524 侵入左面板上沿」。根因是我只保证 base 星心投影，未把「持续微动漂移（Lissajous 三轴正弦）+ 标签实际渲染尺寸」计入。修复：`_pushNeighborsOutOfSafeZone` 目标区按 `microScreenDriftPx=60`（漂移上界）+ 名字标签尺寸（labelNameW=52/NameAbove=12/NameBelow=7）内缩，星心 base 落更保守区，微动后名字 rect 不越底/顶/右、不压面板。
17. **降低微动振幅（可读/不裁切优先的保守处理，未改角色/消息数据）**：原 `microAmpMin/Max=0.5/1.1` 在 dist=9 下投影漂移 ±200px（世界幅度 1.1·√3，屏幕 ≈938·1.905/9），叠加标签尺寸必越界且小半径邻居几何不可达。降为 `0.18/0.32`（相对漂移 √2·0.32/9·938≈47px，取 60px 余量），微动仍可见。负向对照：旧振幅 1.1 下 r=11 邻居名字 rect 越右/越底，新振幅 0.32 下 1280×720 与 900×1000 均全落安全区。
18. **小半径邻居几何可达钳制**：r<dist 时邻居相对相机总偏角 sinθ≤r/dist，可达屏幕半径 = scalePx·tan(asin(r/dist))（r=5→33.7°→x≤825，r=11>9 球包围相机无限制）。目标点超可达圆（反向投影 disc<0 无解）时沿「槽位→目标」方向收缩到圆边界（disc=0 恰可达），真实半径不缩放；若可达圆被面板吃掉则贴左界兜底（记录）。
19. **标签运行时钳制（motion.js 兜底）**：`updateDetailLabels` 名字标签按实际尺寸（高 19px、向右 52px）钳制不越底/顶/右；线标签计入实际宽度（≈200px）钳制到 `[detailSafeRight+8, vw−40−200]`，中点被面板遮住时贴面板右界，可读优先（偏离几何中点，记录偏差）。

### 检查与验证（本轮实测，存档 experiments/galaxy3d-platform-2026-11-15/stage4-2026-11-17/test-*-r1/r2/r3/r4/r5.{out,err,exit}）
- 全量 6 个 JS 测试 exit 0（r1 初版 / r2 首轮审查 / r3 第二轮审查 / r4 第三轮复验 / r5 第四轮预检）：bootstrap / channel / motion / detail / debugpanel / **travel**（新增 `tests/js-travel-test.mjs`）。
- travel 测试覆盖：travelTo 同角色/重入拒绝、贝塞尔控制点偏离、applyTravel(0/0.5/1) 相机沿弧线+弹簧移动+终点落位、endTravel 提交新详情+旧邻居回原位、motion 跳转时间线（busy/_travel/swap-out/swapping/swap-in/perf.travel/面包屑高亮）、快进 150ms、Esc 安全退出不复活、off 直接切换、面包屑 ≤5、travelMs 钳位/reset。
- 审查修复断言（r2）：travelTo 准备后相机 world 不跳（== 起点）、lookStart 跟随当前渲染位（含微动偏移 ≠ home 快照）、lookEnd == target 最终 home、控制点偏离量 == 0.25 × 当前可见连线长（非 home 连线）。
- 第二轮审查断言（r3）：详情稳态距离 == 9、真实 seed2 角色 00 邻居 == 25/27/90 且半径 [5,11]、面板高度固定旧高→晚到数据 height 过渡→退出释放、deferred fetch 异步生命周期（换入后/动画结束后/快进后晚到 + 旧角色不覆盖 + 退出不复活）、失败换入前暂存→换入后可见 + 换入后立即显示 + 仍可退出。
- 第三轮复验断言（r4，真实 Three 投影含视窗偏移）：详情稳态距离 == 9、真实 role00 三邻居 25/27/90 + 单邻居 role01 投影落右侧可读区 [safeRight+40, w−40]×[48, h−48] 且不落相机后、resize（1280×720 与 900×1000）前后均落安全区。
- 第四轮预检断言（r5，微动相位扫描）：真实 role00 三邻居 + 单邻居 role01 在「±amp 各轴 8 顶点 + 轴对齐 + 8 相位」极端微动采样下，名字标签 rect（含实际尺寸 52×19）不越底/顶/右、不压面板（1280×720 与 900×1000）；负向对照旧振幅 1.1 越界证明断言敏感（`.deepworks/tmp/verify-micro-drift.mjs`）。
- `node --check` motion.js / starmap.js / role.js 通过。

### 失败/受限
- 无测试失败。
- **真实浏览器视觉/性能未实测（明确剩余）**：终距 9 下邻居/线标签的真实渲染观感（Node 已用真实 Three 投影矩阵 + 微动相位扫描验证落右侧可读区且标签 rect 不越界，未过真实浏览器渲染像素）、微动振幅 0.32 下的实际视觉活力（漂移幅度约 47px/720px，是否仍够「呼吸感」待真实浏览器观感确认）、线标签避让面板的实际可读性、面板 height 240ms 过渡观感、晚到 role/snapshot 数据落地后的重排高度、失败错误行在真实面板的可见/可退、贝塞尔弧线观感、弹簧无过冲手感、1080p 中档 p95、连续跳转 20 次 dispose 审计——均待外部真实浏览器核对（本轮为 Node/stub 逻辑基准，非视觉通过）。
- 未 commit/push（本轮禁止）。

### 下一步（阶段⑤，待下一条指令推进）
- 退出真正反向（exitMs 1100、反向贝塞尔/反向黑洞收缩、状态与焦点精确还原，复用 origin 快照与 flyEnd/travel 终点）。

## 阶段⑤ 实际状态（2026-11-17，真正反向退出）

### 已完成
1. **进入前独立保存完整总览快照**（`motion.js` `enter()`，移动 canvas 前）：`origin` 从原来仅有 role/nodeEl/seed/beta/t/zoom 扩展为额外保存 `overviewCam`（完整球坐标 az/el/dist/tx/ty/tz/dollyTarget）、`filterRoles`/`matchCount`（筛选）、`scrollX`/`scrollY`（页面滚动）、`focusEl`（进入前焦点）。不再依赖会被 `endCinematic` 清掉的 `_cin.savedCam`，也明确 `detail.savedCam` 只是飞近终点（不是总览）。
2. **starmap 退出反向驱动**（`starmap.js` 新增 6 个方法）：
   - `beginExitReturn(role, overviewCam)`：建 `_exit` 上下文（原点击星 home 位、飞近终点球坐标（优先 `_detail.savedCam`，travel 保留不变；`_flyEnd` 兜底）、总览终点）；
   - `exitDetailForReturn()`：全黑换场——回银河原位（`_homePosArr`）+ 相机回飞近终点位姿（savedCam，target=原点击星）+ 清详情状态（`_detailMode=false`/`_detail=null`），但**保留景深焦点在星**（focusRange 10 / bokehMax 1.6）供镜头拉回逐步复位、保留光丝淡出态；
   - `setExitCollapse(f)`：反坍缩（aFocus 锁原点击星 + `uCollapse`）；
   - `driveExitReturn(p)`：镜头拉回——相机 world 位置 + target 双线性插值（无跳变）、景深复位（焦点星→中心、focusRange 10→400、bokehMax 1.6→0）、光丝渐显（0→1）；
   - `endExitReturn()`：退出结束清理（清 `_exit` + 景深/光丝/坍缩/焦点全复位）；
   - `screenPointNow(role)`：换场后实时投影（不依赖下一帧缓存），作黑洞收缩圆心。
   - `exitDetail(overviewCam)` 增加可选参数：静态退出/取消/清理回「原总览位姿」（未传则回 savedCam，向后兼容）。
3. **motion 退出时间线**（`motion.js`）：`exit()` 按模式分派——full 真正反向 / short 轻量淡出+镜头拉回 / off 直切 / reduced 300ms 淡出；新增 `beginExitFull/beginExitShort/driveExit/doExitSwap/exitStatic/exitStaticFade/abortExit`；`CINEMA` 新增退出时间点（exitFadeMs 260 / exitCollapseStartMs 160–420 / exitHoldStartMs 420–480 / exitHoleStartMs 480–860 / exitStarReturnMs 820 / exitCameraStartMs 760–1100，随 exitMs 比例缩放）。时间轴：0–260 面板/标签淡出（`.imm-exiting`）→ 160–420 径向收拢（`drawReveal` 反向，easeInCubic，圆外黑收拢至全黑）→ 420–480 全黑换场（`doExitSwap`：搬 canvas 回面板 + 相机回飞近终点 + 被点星坍缩态 uCollapse=1）→ 480–860 黑洞反向收缩（`drawHole` 反向 + 引力透镜复用 + 约 820 起反坍缩 `setExitCollapse(1→0)`）→ 760–1100 镜头拉回（`driveExitReturn`，光丝渐显）。
4. **精确还原**：`finishExit` 恢复焦点（`focus({preventScroll:true})` 降级到 `focus()`）+ 恢复进入前 `scrollX/scrollY`；`unmountDetailCanvas` 精确插回 canvas 原位置（nextSibling）+ 恢复总览无障碍列表（roving 焦点）；退出任意当前角色（travel 后）仍回原点击星/原视角（`_detail.savedCam` 保留飞近终点 + `origin.overviewCam` 保留总览）。
5. **perf 真实采样**：`tlStart("exit", exitMs)` → `perf.transitionResults.exit`（真实 rAF 时间戳，复用 enter/short/travel 同一条 transition 链路；调试采样不作性能证据）。
6. **中断安全**：Esc 退出中 → `abortExit` 立即清理；连点/空格退出中不触发（exiting 守卫）；resize 退出中安全（换场后 `setDetailSlot` 因 `_detailMode=false` no-op）；页面隐藏/运行时 reduced → `jumpToEnd` 退出分支 → `abortExit`；history/popstate 只退一次（`exiting` 守卫）。Esc 绑定保留到退出结束（`finishExit` 才 `unbindEsc`），退出时间线中 Esc 可取消。
7. **测试**：新增 `tests/js-exit-test.mjs`（31 项断言）：starmap 数值（driveExitReturn 0/0.5/1 world 插值连续+终点精确回总览+景深复位）、motion 时间线（full 各时段 t≈300 收拢/t≈500 换场 uCollapse=1/t≈850 反坍缩+拉回/t≈1250 完成 dist≈118、off/short/reduced 分派、perf.exit）、生命周期（多次 travel 后回原点击星+非默认相机/筛选/滚动/焦点精确还原、快速再进）、中断（各退出时点 0/200/450/600/900ms Esc + resize/隐藏/reduced 立即清理）。`js-detail-test`/`js-travel-test`/`js-debugpanel-test` 退出相关断言按阶段⑤异步退出语义更新（推进退出时间线到完成）。
8. **黑洞圆心实时跟随（定向复核修正）**：原 D 段黑洞收缩在 E 段镜头拉回之前执行、且只用 420 换场时捕获一次的 `exitStarScreen`，导致 760–860 镜头拉回后光环与原星分离。修正：`driveExit` 把 E 段（`driveExitReturn` 更新本帧相机）提到 D 段之前，D 段每帧实时 `screenPointNow(origin.role)` 作孔/透镜圆心（`exitStarScreen` 仅作投影失败兜底），不再固定 420 坐标；导出 `debugExit = {s,cx,cy,r,ring,swapped}`（`TV.motion.debugExitState()` 只读），供 760/800/840/860 圆心跟随核对。
9. **退出定位调试控件（`?imm-debug=cinema`）**：面板新增「退出转场」按钮 + 退出时间点按钮组 0/200/420/450/600/760/800/840/860/1100。`debugBeginExit` 复用真实 `beginExitFull → tlStart("exit") → driveExit`（不另造假时间线；复用 exit() 的 full 前置但不触发 history.back，便于反复进出）；`debugPause/debugResume/debugSeek` 扩展支持 `tl.mode === "exit"`；新增 `debugSeekExit` 单调定位（回拨被拒），1100 先驱动真实终帧再 `tlFinish` 真实完成并解冻；Esc 清理、按钮不触发 skip；状态行区分 enter/exit（exit 显示圆心实时值）；面板标注「退出定位仅几何/幕布；CSS 文字过渡仍墙钟推进」，不当性能数据。
10. **退出完成态状态行修复（外部实测缺陷）**：`tlFinish` 会清 `tl.mode`，原 `debugUpdateStatus` 只依赖 `tl.mode === "exit"` 判断，导致 1100 完成态变回「s=1400ms」。新增独立 `debugLastMode`（最近调试模式），`debugUpdateStatus` 用 `tl.running ? tl.mode : debugLastMode` 判断，`debugSeekEnter/debugSeekExit` 入口记录模式；完成态正确保持「退出 s=1100ms | 已完成 | 已解除冻结」。测试补精确 DOM 文字断言（非只查清理）。

### 偏差与保守假设
1. **反坍缩坍缩态锚定**：换场（420–480）即 `setExitCollapse(1)` 把被点星置坍缩态（scale 0、亮度×2.2），480–820 黑洞收缩期间被点星不可见，820 起 `setExitCollapse(1→0)` 反坍缩（scale 0→1、亮度回落，easeOutCubic）。
2. **short 退出**：无黑洞/无收拢，`beginExitShort` 立即换场（回飞近终点 + 清详情）+ canvas 搬回 + 左列淡出，`driveExit(short)` 仅镜头拉回（飞近终点→总览），时长 `shortMs`（450ms）。
3. **reduced 退出**：300ms 淡出，相机直回总览（无镜头/黑洞），canvas 先回面板、左列单独淡出。
4. **筛选/seed/beta/t 不强制回写**：详情会话中不被改写（render 才改 filterRoles），退出天然还原；已保存快照供防御性核对（测试断言不变）。
5. **光丝渐显口径**：进入时光丝 0–300ms 淡出（fadeF→0），退出镜头拉回阶段 `driveExitReturn` 渐显（fadeF 0→1）；off/reduced 光丝保持全亮（无飞近转场）。
6. **镜头拉回采用 world 双线性插值**（非严格反向贝塞尔）：world 位置 + target 双线性插值 + easeFly，保证无跳变、world 连续、终点精确等于总览位姿，观感为「拉回 + 视角归位」。
7. **黑洞圆心实时投影**（定向复核后）：D 段黑洞收缩的孔/透镜圆心不再缓存 420 换场坐标，改为每帧 `screenPointNow(origin.role)` 实时投影（E 段先更新本帧相机矩阵，再投影），480–760 相机未动时结果与换场坐标一致、760–860 跟随镜头拉回，消除光环与原星分离。`exitStarScreen` 保留为 `screenPointNow` 返回 null 时的兜底。

### 检查与验证（本轮实测，存档 experiments/galaxy3d-platform-2026-11-15/stage5-2026-11-17/test-*-r3.{out,err,exit}）
- 全量 7 个 JS 测试 exit 0（bootstrap / channel / motion / detail / debugpanel / travel / **exit**，UTF-8 stdout/stderr/exit 分存）。
- `node --check` motion.js / starmap.js 通过。
- exit 测试 38 项断言全过（数值 + 时间线 + 生命周期 + 中断 + **圆心实时跟随 7a + resize 重测 7b**，见上）。
- debugpanel 测试新增「退出定位控件」断言全过（按钮组 0/200/420/450/600/760/800/840/860/1100、420 换场、回拨拒绝、760/840 圆心、1100 真实完成解冻、**1100 完成态状态行精确 DOM 文字 =「退出 s=1100ms | 已完成 | 已解除冻结」**）。
- 未 commit/push（本轮禁止）。

### 失败/受限
- 无测试失败。
- **真实浏览器视觉/性能未实测（明确剩余）**：退出反向时间线的实际观感（径向收拢→全黑换场→黑洞反向收缩→反坍缩→镜头拉回的连续性与节奏）、光环 2px 恒定厚度/透镜克制度（复用第七节幕布绘制，Node stub 只验证调用链）、光丝渐显与景深复位的连续观感、镜头拉回手感、退出后焦点/滚动真实浏览器行为、1080p 中档退出 rAF p95、连续进出 20 次 dispose 审计（阶段⑥）——均待外部真实浏览器核对（本轮为 Node/stub 逻辑基准，非视觉通过）。

### 下一步（阶段⑥，待下一条指令推进）
- 首 90 帧实测定档、运行时 context-loss 动态回退、完整 dispose 审计（geometries/textures/RenderTarget 连续进出 20 次回到初值）、无障碍逐项核对（进度表预置待办不变）。


## 阶段⑥（2026-11-19，降级性能与交付收尾：90 帧定档 / 完整 dispose / 动态回退）

### 已实施
1. **真实 90 帧定档（starmap.js + motion.js）**：`render()` 后开 90 样本窗口；`_tick` 在渲染节流之前收集**真实未截断 rAF 间隔**（0<dt<200ms），截断/跳变帧（≥200ms）序列作废并**重开完整 90 样本窗口**（不折减名额）；隐藏（`_ensureLoop` 停排）/调试冻结（`_tick` 首行守卫）不进样本；循环重启由 `_ensureLoop` 重置基准。90 个有效样本后 `_finishCalib` 实测初档：p95≤16.7 且 0 超 32ms → high；p95≤24 且超 32ms≤1 → mid；否则保守 low；样本不足 8 保持 low 不虚报。`motion.setCalibTier` 仅在 `params.tier==="auto"` 时更新 `autoTier`（**手动 tier 始终优先**），随后 `adaptAutoTier` 按转场采样继续 adapt；`calibration()`（map/motion 双侧）诚实导出进行中/完成/summary；初档立即 `_applyTier`（dpr/dust/nebula）。
2. **完整生命周期（starmap.js）**：`_disposeSceneObject`（geometry+material+material.map，数组型兼容）+ `_disposeSceneAll`（scene.traverse 全遍历 + 12 个直接持有 geo/mat 兜底）+ `destroy()` 完整化（travel/detail 回调清空、lensEnd、cancelLoop、scene 全释放、renderer.dispose、window/document 级监听精确解绑、DOM 移除、幂等）；**nebula 重建（档位切换）及时 dispose 旧 Sprite 材质与 CanvasTexture**（修复泄漏点）；`_bindGlobal/_unbindGlobal` 登记制解绑（resize/scroll/pointermove/pointerup/pointercancel/visibilitychange）；`resourceInfo()` 导出 `renderer.info.memory`（不可用返回 null 不虚报）；`forceLoseContext()` 供真实浏览器 QA。
3. **动态回退（starmap.js + motion.js + style.css）**：`webglcontextlost` → `_fallBackToLegacy("运行时 WebGL 上下文丢失")`：①`motion.handleContextLoss`（active/busy/exiting 时 `cleanup()` 安全结束：canvas 搬回、透镜释放、inert/幕布/history 清理，无动画直清）→ ②3D 立即停 + `_disposeSceneAll` + renderer.dispose + 解绑 → ③`createLegacy` 保留真实 data/callbacks（`_opts` 构造期保存）/筛选（selectedRole）→ ④**300ms 降级转场**（`.imm-fallback-fade` 淡出 3D 画布、`.imm-fallback-in` 淡入 legacy，320ms 后移除 3D DOM）→ ⑤**接口代理**：外部已持有的 map 实例 `render/setSelected/screenPointOf/destroy` 转发 legacy，`network` 保持更新；`enterDetail/travelTo/exitDetail` 置 null（motion 自动走 `enterLegacy` 300ms 淡入淡出）；透镜/转场桩为空实现不崩；`webglcontextrestored` 不回 3D（GPU 资源状态不可信）。工厂回退（无 WebGL/vendor 404）路径沿用阶段①。
4. **无障碍 Tab 落点修复（starmap.js）**：总览视角键盘操作从 `aria-hidden` 的 3D 画布迁到外层 `.starmap-canvas`（tabindex=0 + role=application + aria-label）；3D 画布 gl 保持 aria-hidden 且**无 tabindex，不再成为 Tab 落点**；视觉隐藏角色列表 roving 路径独立不变。
5. **测试**：新增 `tests/js-stage6-test.mjs`（59 断言）：高/中/低帧率实测初档、截断作废重开窗口、手动优先、summary 诚实；destroy 全释放计数平衡（幂等语义对齐 r128）、nebula 重建释放、resourceInfo；context loss 回退全链（标记/淡出移除/代理/motion 安全结束/转场中直清/restored 不回 3D/回退后再进详情走 legacy 300ms 淡入淡出/代理 destroy）；reduced 运行时切换 + 空闲自转停。
6. **回归**：八套 JS 测试 exit 0（bootstrap/channel/motion/detail/debugpanel/travel/exit + 新 stage6）；`node --check` starmap.js/motion.js 通过。日志：stage6-2026-11-18/test-js-stage6-test-r1.{out}、test-js-exit-test-r6-regression.out。

### 测试证据限制（如实）
- Node/stub 仅为逻辑基准：**真实 1080p 60fps perf（enter/exit/travel p95、>32ms 帧）、20 次真实 full 进出资源基线（renderer.info.memory 回初值）、真实浏览器 context loss（forceContextLoss）、Tab 环回、对比度**留真实浏览器 QA（下一步，1080p 中档固定、cinema full）。

### 下一步
- 真实浏览器 QA（127.0.0.1:8767）：perf 三转场 + 20 次基线 + context loss + Tab/对比度。
- 交付：源文件包 + manifest（SHA256）+ 参数表 + 偏差假设 + 12 项验收状态；handoff-stage6。


### 阶段⑥审查修正（2026-11-19，外部只读审查后）：定档采样语义纠正

- **修正前问题**：`_tick` 以 `0<calibDt<200` 过滤间隔，筛掉可见运行中的长帧（掩盖真实卡顿）；`else` 分支清空 `_calibIntervals` 但不重置 `_calibRemaining`，最终可能不足 90 个实际样本就完成定档。
- **修正后语义（starmap.js 四处 + summary 说明）**：
  1. 收集块改为 `!_calibDone && _calibIntervals.length < 90` 守卫；**所有有限正 rAF 间隔原样计入**（含 >200ms 真实卡顿长帧），`calibDt > 0 && isFinite(calibDt)` 即 push；**不以慢帧作废样本**。
  2. 仅明确边界断开基准：`_ensureLoop`（隐藏恢复/冻结解除/循环重启）只重置 `_calibPrevTs = -1`，**不再清空已收集样本**，暂停时长不混入样本。
  3. `_calibRemaining` 恒由 `90 - samples.length` 派生（push 后同步赋值），`calibration().frames_left` 亦直接派生，样本数恰 90 时 `_finishCalib`。
  4. **初始校准仅首次窗口**：`render()` 仅在 `!_calibDone` 时重置采样窗口（首窗进行中遇数据变化重测；完成后 render/筛选不重置初档）；手动 tier 保持最高优先（`setCalibTier` 手动模式直接返回，未改）。
- **测试更新（js-stage6-test.mjs，替换原"截断作废"块为三组）**：①`calib long`：250ms 长帧原样计入（collected 29、不重开窗口），样本恰 90 完成，max=250、超32ms=1，档位如实降为 mid（非虚高）；②`calib hidden`：visibilitychange 停循环，恢复首帧（含 5s 暂停）只重设基准、暂停时长不混入、已收集样本保留；③`calib once`：完成后 render/筛选不重置初档（summary 引用不变），进行中 render 重开窗口重测。
- **验证**：八套 JS 测试全部 exit 0（含更新后 stage6 71 断言）；`node --check` 通过。日志：stage6-2026-11-18/test-js-stage6-test-r2.out。


### 阶段⑥ 审查修正 r2（2026-11-19，动态回退接口中间审查 + QA 面板）

- **审查来源**：外部对 `_fallBackToLegacy` 的中间审查（筛选丢失 / 旧 DOM 残留 / oldCanvas 区分 / destroy 幂等与定时器）。
- **修正项（starmap.js）**：
  1. **真实筛选转发**：`legacy.render(net, { filterRoles, matchCount })` 携带回退时 3D 真实筛选（此前 `{}` 会清空筛选）。
  2. **oldCanvas 区分**：保存 `_oldCanvas`；300ms 降级转场 fade 加旧 3D 画布、in 加 `legacy.canvas`；320ms 定时器只删 oldCanvas，不误删 legacy 新 DOM；定时器存 `_fallbackTimer` 可取消。
  3. **公开字段同步 legacy**：`canvas/_nodes` 改指 legacy 真实对象，`hoverRole=null`、`_cin/_cinematic` 清 3D 残留；render/setSelected 代理同步 `filterRoles/matchCount/selectedRole` 真实值（motion.js 直接读这些字段）。
  4. **destroy 幂等 + 定时器取消**：`_destroyed` 标志；destroy 先 `clearTimeout(_fallbackTimer)`、`legacy.cancelLoop()`（legacy 无 destroy 方法），再清理 DOM；销毁后 320ms 回调直接 return（不读空 legacy）。
  5. **接口代理补齐**：beginFocus/endFocus/setZoom/resetLayout/snapLayout/cancelLoop/_motionLocked/_staticNow 转发 legacy；3D 转场链（applyTravel/endTravel/endCinematic/setCollapse/beginExitReturn/setDetailFrameCb/setDetailNeighborCb/canvasRect）安全空实现。
- **QA 诊断面板（app.js + style.css，brief 第 6 项）**：仅显式 `?imm-debug=qa` / `#imm-debug=qa` 加载；只读诊断（渲染模式 / renderer.info.memory / 相机 / 首 90 帧校准摘要 / perf.transitionResults / viewport / DPR / tier，每秒刷新）；「20 轮真实进出基线」按钮（首轮进入前取基线、固定 tier=mid + cinema full、真实 rAF 转场播放不冻结、逐轮记录、RESULT-BASELINE JSON）；「真实 context loss」按钮（forceLoseContext 真实事件路径 → 回退自检 RESULT-CONTEXTLOSS JSON）；`TV.stopQaPanel` 供测试清理；幂等创建双保险（标志 + querySelector）。
- **测试（js-stage6-test.mjs，71→87 断言，真实验证而非“已包装”）**：同引用 Set 筛选转发断言；canvas/_nodes 同步指向 legacy 断言；legacy 画布未被误删；代理 render 同步筛选真实值（同引用）；setSelected 同步 selectedRole；destroy 幂等（二次调用不崩）；fast-destroy 用例（回退后立即 destroy、400ms 后无回调异常）；QA 面板结构 / 只读诊断真实验证（经 TV.views.home.map 真实路径装配）。
- **结果**：八套测试全部 exit 0（stage6 87 断言）；`node --check` starmap.js / app.js 通过。
- **日志（编码修正）**：r1/r2 时代码 `| Out-File -Encoding UTF8` 经 PowerShell 管道损坏中文；本轮起改为 `cmd /v:on /c "node ... > out 2> err & echo exit=..." ` 三分存且 UTF-8 正常：stage6-2026-11-18/test-js-*-test-stage6reg-r3.{out,err,exit}（8 套）。r1/r2 保留为当时真实记录（乱码即当时损坏证据，不重写）。
- **QA 入口（真实浏览器）**：`http://127.0.0.1:8767/?imm-debug=qa#/seed/2`（search 命中，hash 路由不受污染），页面右下角面板；20 轮基线与真实 context loss 由外部在真实浏览器操作读取（本机 Node/stub 仅逻辑验证，不作为真实性能结论）。


### 阶段⑥ QA 面板真实浏览器反馈修复（2026-11-19，r3）

- **来源**：外部真实浏览器（`?imm-debug=qa`）实测反馈四项。
- **修正项（app.js）**：
  1. **20 轮 enter 完成判定**：motion.enter 成功路径无返回值（undefined），删除 `if (!ok)` 误判（曾致首轮误报"enter 失败，中止"但实际已进入详情）；仅显式 `=== false` / 异常算同步失败，完成与否一律以真实状态轮询判定（active 且非 busy，15s 超时中止）。
  2. **fmtPerf 真实字段**：motion summary 实际键为 `sample_count` / `frames_over_32ms`（此前 `frames`/`over32` 恒显示 undefined）。
  3. **回退画布自检**：`threeCanvasRemoved` 以 `_oldCanvas`（保存的旧 3D 画布引用）判定已移除；新增 `legacyCanvasUsable`（map.canvas === legacy.canvas 且已连接 DOM），并纳入回退自检结论。
  4. **基线时机门槛**：本页已有进入记录（当前 active，或已有 enter 转场采样）则中止并提示"刷新页面（保留 ?imm-debug=qa）后重测"（基线必须刷新后、首次进入前取）；固定 tier=mid 后等 `effTier()==="mid"` 生效 + 两帧 rAF（完成一次正常渲染）再取基线。
- **外部真实观测**：中间页初值 geometry=5 / texture=6；当前页面已手动返回，将在刷新后重新测基线。
- **测试**：87→88 断言（新增 perf 真实字段显示验证 sample_count=3 / frames_over_32ms=1）；八套测试全部 exit 0。
- **日志**：stage6-2026-11-18/test-js-*-test-stage6reg-r4.{out,err,exit}（UTF-8 三分存）。
- **真实验收分工**：20 轮基线 / 1080p / 真实 context loss 由 GPT 通过可见按钮在真实浏览器继续（本机 Node/stub 仅逻辑验证）；不再尝试 CDP。


### 阶段⑥ 真实 QA 失败证据修复（2026-11-19，r4：详情资源未回基线 + 真实 perf 如实记录）

- **外部真实证据**（stage6-qa-initial-2026-11-19.txt）：1280x720 DPR=1.5、tier=mid、cinema=full；首次进入前基线 geometry=5/textures=6；旧版按钮误中止但真实完成一次 enter→手动 exit 后 memory=7/7（geometry +2 / texture +1），未回首次基线；真实 enter p95=45.9ms/max91.7ms、exit p95=45.8ms/max58.4ms（>32ms，真实失败保留，不改阈值；尚非 1080p）。
- **根因（geometry +2）**：exitDetail / exitDetailForReturn 仅置 `_detailNeighborLines`/`_streamPoints` `visible=false`，详情惰性资源（_detailNeighborGeo/_streamGeo 的 geometry+material）永久滞留——首次进出后 renderer.info.memory.geometries +2 不回落。
- **修复（starmap.js）**：新增 `_releaseDetailResources()`（geometry/material dispose + scene.remove + 引用清空），exitDetail 与 exitDetailForReturn（motion 反向驱动链换场）两处统一调用；travelToRole 详情间滑行的临时隐藏仍走 visible（endTravel 复用重建，不释放）；下次进入惰性重建。
- **texture +1（诚实边界）**：代码静态排查未定位详情路径 texture 创建（lens 转场 rt 配对释放 ✓、nebula 重建已 dispose ✓、dust 复用 geometry ✓）；待刷新后真实 20 轮数据判定：若逐轮累积为真泄漏继续追查，若首轮 +1 后稳定则为一次性初始化计数，如实记录。
- **QA 增强（app.js）**：20 轮每轮记录真实 enter/exit 转场摘要（sample_count/p50/p95/max/frames_over_32ms，本场覆盖式摘要、enter 在 exit 开始前取无竞态）；RESULT-BASELINE 增加 p95_over_32ms_rounds、max_enter_p95_ms、max_exit_p95_ms——真实性能失败如实呈现，不修改 32ms 阈值。
- **测试**：stage6 88→92 断言（新增 detail-release 4 条：进入创建/退出彻底释放/再次进入惰性重建真实验证）；八套测试全部 exit 0。
- **日志**：stage6-2026-11-18/test-js-*-test-stage6reg-r5.{out,err,exit}（八套）与 -r6（stage6 最新 92 断言）。
- **后续**：GPT 刷新页面（保留 ?imm-debug=qa）后重测 20 轮基线与真实 context loss；1080p 验收待真实条件。


### 阶段⑥ 回退后 render 重建同步修复（2026-11-19，r5：context loss 后焦点落 BODY）

- **外部真实证据**（stage6-contextloss-initial-2026-11-19.txt）：新 QA 触发真实 context loss 后回退自检全部通过（SVG1/canvasGL0），角色00 Enter 能进详情，但**返回后焦点落 BODY 而非原星**。回退自检的 proxyRenderOk 会再次 render——暴露代理同步缺陷。
- **根因（外部源码线索证实）**：legacy.render 每次调用全量重建 _nodes/_nodeIndex（starmap-legacy.js render 开头重建节点表）；而 3D 回退代理只在初次 fallback 时同步一次，后续代理 render 仅转发不同步——map._nodes 指向上一轮已断开 DOM；motion.finishExit 焦点还原又用 enter 时快照的 nodeEl（脱离文档 → focus 无效 → 焦点落 BODY）。
- **修复（starmap.js + motion.js；legacy 原文未动）**：
  1. 代理 render 每次调用后逐次重新同步 _nodes/_nodeIndex/canvas 为 legacy 最新真实对象（starmap.js E2）。
  2. fallback 初次同步补 _nodeIndex；同时清空 3D a11y 代理残留（_a11yItems/a11yList = null，防退出焦点取失效元素）（starmap.js E1）。
  3. motion.finishExit 焦点还原优先实时取 map._nodes[o.role]（连接中的新节点），而非 enter 快照；3D 正常路径 a11yList 分支行为不变（motion.js E3）。
- **测试（真实验证，非"已包装"）**：
  - js-stage6-test.mjs 92→96 断言：回退后 _nodeIndex 同步 + a11y 残留清空；再次 render 后 _nodes/_nodeIndex 逐次同步（同引用+旧表已换）；详情中再次 render（QA 自检同款序列）后退出，焦点回重建后的新节点（document._lastFocus === 新 g 且连接）。
  - js-motion-test.mjs 105→108 断言：详情中再次 render 全量重建节点 → 退出焦点回新节点（不落 BODY/旧节点）+ 新节点 connected 可聚焦。
- **结果**：八套测试全部 exit 0（共 526 断言全绿）；node --check 通过。
- **日志**：stage6-2026-11-18/test-js-*-test-stage6reg-r7.{out,err,exit}（8 套三件套，UTF-8）。
- **合并状态**：与本阶段 QA 修复（r2-r4：误报/真实字段/画布自检/基线门槛/详情资源释放）合并完毕；待 GPT 刷新页面后真实 20 轮基线 + context loss + 1080p 复测，再做最终通过结论（未实测项不勾）。


### 阶段⑥ 收尾交付（2026-11-19，r6：texture 修复 + 对比度修复 + 性能如实 + 完整交付）

- **外部 1080p 复测证据**（stage6-1080p-20cycles-geometry-fixed-2026-11-19.txt）：1920x1080/DPR≈1/mid/full，真实 20 轮全部完成；**geometries 5→5 回首次基线 ✓（r4 修复生效）**；textures 6→7（第 2 轮起 +1，稳定不累积）；每轮 enter/exit p95 均超 32（max enter p95=54.2ms / max exit p95=54.2ms，20/20 轮失败）。
- **textures +1 根因与修复**：聚焦环纹理（_ringTex）此前在首次显示（键盘聚焦或选中且非电影模式——首轮 exit 后 selectedRole 置位）时才首次渲染上传 GPU 计入 renderer.info.memory——与"第 2 轮起 +1"的实测时序完全吻合。修复：总览构造期 renderer.initTexture(_ringTex) 预上传（starmap.js），首次基线即包含该静态资源（预期修复后基线 textures=7、末轮 7 回基线；不通过跑一遍后改基线）。QA CountedRenderer 加 initTexture spy，calib 三用例断言预上传发生。
- **QA 诊断补 WebGL 环境**：refresh() 新增 WebGL 行（gl.VERSION / UNMASKED_VENDOR / UNMASKED_RENDERER（WEBGL_debug_renderer_info）/ maxTextureSize）；enter/exit/travel 三种真实转场采样保留展示。
- **对比度缺陷修复（brief 第 5 项已定位项）**：亮主题 --muted(#6e6e73) 的 .cond-col dt 在沉浸深底（#03040a/#1b1d2b）仅 3.29–4.04:1；.imm-overlay .cond-col dt 统一覆盖 rgba(232,236,245,0.62)（理论对比 ≈6.1–6.3:1，两主题成立；暗主题 --muted 本身达标）。
- **性能（如实未达标，阈值未改）**：p50≈20.8（基线帧已超 16.7 预算）/p95≈50/>32ms 帧约 24%；主嫌疑 1080p 全屏 nebula 叠加 fill-rate；可行修复方向（nebula 半分辨率 RT / mid 档面片数 / InstancedMesh 合批）记录于 handoff §5，未实施（视觉/回归风险，待决策）。
- **测试**：stage6 96→99 断言（+3 聚焦环预上传）；debugpanel 48；八套全部 exit 0。
- **交付（brief 第 8 项）**：stage6-source-package/（21 文件 + manifest.sha256，Three r128/MIT 固定 SHA256 9274BBCE…）；handoff-stage6.md（参数表/偏差假设/12 项逐条验收/性能分析/剩余项）；本 progress r2–r6 节。
- **12 项验收结论**：1/2/3/4/5/6/8/9/10/11/12 通过（其中 2 的 textures 子项与 5 的真实叠加背景逐像素核验、8 的真实浏览器逐项留外部复测确认）；**7 真实性能未达标（如实）**。
- **剩余**：真实浏览器复测（刷新后 20 轮确认 textures 基线一致、context loss 后退出焦点回原星、reduced/Tab/对比度真实叠加背景）；性能修复方向决策。


### 阶段⑥ 真实性能修复 r7（2026-11-19：幕布限频 + conic 单 stroke + lens DPR 单位，均经真实计时/线索定向定位）

- **外部线索（只读核查证实）**：①motion.makeCurtain 每次 tlTick 在全视窗 Canvas 画渐变 + 128 段独立 stroke，rAF≈240Hz 高刷屏下幕布重绘未限频（星图 60fps 门槛的 4 倍多余重绘）；②lensBegin 的 uRes 为 viewport×dpr 物理像素，而 lensUpdate 接收 CSS 坐标未转换，dpr≠1 透镜偏心（此前仅 dpr≈1 环境验证）。外部环境：Intel UHD / ANGLE D3D11 1920×1080（非软件 stub）。
- **幕布修复（motion.js，两方向均实施）**：
  1. **限频（真实时间驱动 ≤60fps，保留原始 rAF 采样）**：drawHole/drawReveal 共享 lastDraw，performance.now 差 <1000/60ms 跳过重绘（canvas 保留上一帧内容）；tlTick 的 t 与 perf.transitionFrame 仍用原始 rAF 时间戳（不丢采样、不冻结时间线）。
  2. **conic 单次 stroke**：128 段独立 stroke → createConicGradient 单次 stroke（16 stop 精确采样逐段版同一 (cos+1)/2 亮度包络：亮侧 1.0→暗侧 0.55，.45 固定不对称、方向固定；唯一 2 CSS px 厚度不变；纯矢量无缩小纹理放大）；无 conic 支持环境回退原 128 段逐段绘制（视觉语义一致）。
  3. **分阶段真实计时（不凭猜测）**：curtainStats（draws/skipped/ms 累计，TV.motion 导出）+ QA 诊断新增 curtain(真实计时) 行——外部复测时可直接读出幕布 2D 重绘与 3D 渲染的分阶段耗时占比。
- **lens DPR 单位统一（starmap.js）**：lensUpdate 将调用方 CSS 坐标（screenPointOf−rect.left）×dpr 转物理像素再进 shader（dpr=1 与原行为完全一致；dpr≠1 不再偏心）。
- **测试（stage6 99→107 断言）**：curtain-throttle 4 条（转场中幕布已绘制且多余重绘被跳过 / 高频 rAF 帧全部跳过 / 真实时间推进 ≥16.7ms 后恢复绘制 / 计时统计为数值）——用"虚拟 rAF 快速步进 + 真实墙钟几乎不动"模拟 240Hz 场景验证限频真实生效；lens-dpr 6 条（dpr=1/1.5/2 三档：uRes 为物理像素 + CSS 坐标统一转换中心/半径/最大半径）。
- **结果**：八套测试全部 exit 0（共 539 断言）；node --check 通过。源文件包已重新生成（manifest 更新）。
- **待外部真实复测**：Intel UHD/ANGLE 1080p 下 enter/exit p95 与 >32ms 帧数变化（阈值未改，不预设达标结论）；QA 诊断 curtain 行的分阶段耗时数据；dpr1.5 真实视觉核验（透镜居中）。


### 阶段⑥ handoff 只读审查更正 r8（2026-11-19：对齐 task-spec 十六节原文，吸收两份新真实证据）

- **更正（外部只读审查指出，全部核实后修正 handoff-stage6.md）**：
  1. §4 验收改为**严格逐条对应 task-spec 第十六节原 12 项**（不再使用「brief 8 项+交付 4 项」结构）；仅 stub 通过而真实未验的项不再整体✅——新状态分布：7 项真实通过（1/2/6/7/10/11/12）、4 项部分（3/4/5/8，真实已验子项与未归档子项分列）、1 项未达标（9 性能）。
  2. 项目名称更正：非力导向布局——**固定银河排版**（mulberry32 固定种子旋臂，位置仅为排版、与数据无关；已核 task-spec 第一节「位置仅为排版…布局必须确定且稳定」）。
  3. §5 删除无证据数字（原「6 层全屏 quad+200 光丝+320 节点 sprite、fragment≈20ms」错误）：按源码核实的真实负载为——角色星=network 节点数（seed2=120）单 Points、星尘 mid 5200（9000/5200/2200 三档）、星云 6 片 30–70 单位 fbm 贴片（非全屏；low 3 片）、光丝=该轮实际 edges 条数；fill-rate 等归因全部**标注为假设**（无 GPU/分阶段计时证据，不作瓶颈结论）。
  4. §2 参数表扩为规格第十四节全部集中参数（CINEMA 全表 motion.js L28-60 + GALAXY/DETAIL starmap.js L172-216 + 面板滑杆/L3139-3193 + 阶段⑥定档），含位置与含义。
  5. 「剩余全部不阻塞」措辞删除：性能第 9 项为**未完成验收项**，如实单列。
- **新真实证据归档（r7 修复链路上外部已复验两项）**：
  - `stage6-1080p-20cycles-texture-initialized-2026-11-19.txt`：聚焦环预上传后，基线 {geo 5, tex 7}，20/20 轮全程 {5,7}，末轮=基线 → **验收第 10 项真实通过**（textures 与 geometry 均回初值）。
  - `stage6-contextloss-focus-fixed-2026-11-19.txt`：RESULT-CONTEXTLOSS 全过（proxyRenderOk/proxyFocusOk/threeCanvasRemoved/legacyCanvasUsable/fallbackDone）+ 回退后 render 重建→role00 Enter→返回真实 focus g、aria-label 正确、isConnected=true → **回退+焦点还原链路真实通过**（验收第 7/11 项证据补强）。
- **性能（验收第 9 项）状态如实**：仍未达标（该 20 轮证据为 r7 幕布/lens 修复**前**的真实测量：enter p95 50–62.5、exit p95 41.7–45.9、20/20 轮 >32）。r7 修复（幕布限频+conic+lens DPR）已落地并 539 断言全绿，但**真实 p95 复测未做，不宣称完成、不预设达标结论**；复测后若仍不达标，按 handoff §5 修复方向决策。
- 源文件包 manifest 复核：包内为源码/测试 21 文件（handoff/progress 不在包内），r7 后已重生成；本轮仅文档更正，manifest 哈希应不变（已复核幂等）。


### 阶段⑥ 恢复 r9（2026-11-19：分阶段 profile 归因基建——长帧归因/直方图/lag/GPU finish 探针）

- **恢复背景**：旧⑥会话反复卡“停止中”，本会话按 stage6-recovery-brief-2026-11-19.md 恢复；①–⑤与已验证成果全部保留未重做。性能现状（幕布优化后、DW 重复预览已关）：max enter p95=41.6ms / max exit p95=33.5ms，19/20 轮 p95>32（阈值 p95≤20 且 >32ms 帧数≤2 不可改）；幕布真实 CPU 仅 0.04ms×1509 次，不能解释卡顿；无幕布旧版 travel00→25 也失败（p50 25.1/p95 max 62.5/>32=9）→ 需要真实分阶段 profile 定位（drive/matrix/DOM/3D 提交/合成），不能盲认幕布或未实测归因。
- **既有真实数据分析（20 轮证据）**：exit p50 恒 4.2ms → rAF≈240Hz；enter p50 在 4.3/8.3ms 间轮换（≈4.17 与 8.33ms 量子边界抖动）；p95 稳定 33.3–37.5ms ≈ 8×4.17ms 周期、>32ms 帧约 6%——指向合成器/GPU 层偶发停顿而非主线程 JS 恒定负载（待 r9 埋点真实数据验证，不预设结论）。
- **profile 基建（仅 ?imm-debug=qa 收集，正常页面零开销，qaProfile 守卫）**：
  1. **lag 归因（motion.js）**：transitionFrame 记录 rAF 回调排队延迟（performance.now()−rAF ts）与 >32ms 长帧事件（关联上一渲染帧分阶段数据）→ lag 小=合成器/GPU 停顿、lag 大=主线程阻塞，是长帧归因的直接判据。
  2. **间隔直方图**：transitionEnd summary 新增 interval_hist_ms（240Hz 4.17ms 量子 11 桶）+ lag_p50/p95/max + longframes（本转场最近 12 条，含 at_ms 时间分布模式）。
  3. **渲染帧分阶段 CPU 计时（starmap.js _tick）**：drive/proj/render提交/dom 各段写入 perf.frameStages（last 供长帧归因；hist 仅转场期间累计，上限 4000 条）。
  4. **GPU finish 探针（QA 可选开关）**：开启后每渲染帧 render 后强制 gl.finish()，量化真实 GPU 帧耗（含提交）——弥补“CPU renderer.render 提交耗时不等于 GPU 完成时间”；探针期间数据只作归因不作达标结论。QA 面板同步显示 EXT_disjoint_timer_query_webgl2 可用性。
  5. **QA 面板（app.js）**：新增 profile/gpu(longframes/GPU timer query) 诊断行、「GPU finish 探针」toggle 按钮、20 轮每轮 enter/exit 归因 log 行；initQaPanel 置 qaProfile=true、stopQaPanel 复位（零开销恢复）。
- **顺带真实缺陷修复（starmap.js）**：setExitCollapse 增加 !this._roleGeo 销毁防御——destroy 后 motion 侧遗留退出回调在已释放 map 上调用会崩（测试暴露：幕布用例 exit 时间线未推进完即 destroy，后续 stepFrames 复活 tlTick 触发；真实浏览器路径 cleanup→tlReset 不触发，防御为低成本保险）。
- **测试（js-stage6-test.mjs 99→110 断言）**：+11 条 profile 真实验证（qaProfile=false 零收集×3 / 转场渲染帧分阶段写入+hist 转场累计+长帧归因明细+summary 归因字段×6 / GPU 探针开记录 t_gpu、关回 null×2）；QA 面板断言扩展（GPU 探针按钮、qaProfile 生命周期）；幕布用例修正（exit 后 stepFrames 推进完成再 destroy，消除遗留时间线复活污染）。
- **结果**：八套测试全部 exit 0（r11 三件套日志）；node --check 通过；源文件包已重新生成（manifest 21 文件，legacy 8F017B… 与 Three 9274BBCE… 哈希不变）。
- **采样指引**：stage6-2026-11-18/stage6-profile-sampling-guide-2026-11-19.md（外部两步采样：常规 20 轮读归因行 → GPU finish 探针 20 轮读 gpu 行）。
- **下一步（依赖外部真实采样）**：外部 GPT 按 guide 在 ?imm-debug=qa 采样并回传 qa-log（lag/longframes/直方图/gpu finish p50-p95）→ 按真实证据定向优化（保留阈值与设计语义）→ 外部复测 20 轮 → 补齐 reduced/打断/无障碍真实 QA 与最终交付。未实测不宣称通过。


### 阶段⑥ 恢复 r10（2026-11-19：真实性能两组复测达标口径更新 + lens y 翻转修复 + QA 显式验证入口）

- **8767 恢复**：只读预览 http://127.0.0.1:8767/（Start-Process 脱离执行，单实例 pid 14248，未开副预览；HTTP 200）。
- **真实性能两组 20 轮复测结果（外部证据，GPU finish OFF；优化前 41.6/33.5 旧证据保留不删）**：
  - 第一组 stage6-visible-stable-result-2026-11-19.json（稳定前台）：max enter p95=16.7 / exit p95=12.5（p50 恒 4.2ms）；第 1 轮 enter >32ms 5 帧（首用轮），其余 0–2 帧。
  - 第二组 stage6-1080p-visible-ready-formal-2026-11-19.json（真实 90 帧完成后刷新首进）：max enter p95=12.5 / exit p95=8.4；除第 19 轮 exit 3 帧 >32ms（孤立长帧）外其余 19 轮完整通过。
  - 两组基线 {geo:5, tex:7} 全程不变（验收第 10 项再证）。**p95 口径两组全达标；>32ms 帧数口径 40 轮中 2 轮超出 ≤2**——handoff §4 第 9 项从 ❌ 改为 ⚠️ 部分达标（如实，阈值未改，勿推断归因：GPU probe 组只用于诊断不作验收）。
- **首用/孤立长帧冗余检查（静态可证实口径）**：motion.js 每帧路径无 getBoundingClientRect/measureDetailSlot（L694/727/1197/1369/1410 均一次性）；幕布限频已有、投影矩形缓存已有——未发现可证实的每帧冗余工作，按约束（勿调阈值/冷启动采样/rAF 定义/动效）不做投机修改。
- **lens y 轴翻转修复（starmap.js lensUpdate）**：LENS_FRAG p=vUv*uRes 为 PlaneGeometry 底部原点 uv（v=0 在屏幕底部），而调用方（motion.js screenPointOf−rect.top）传 CSS 顶部原点 cy——此前 y 未翻转导致扭曲中心上下镜像（RT 中心样本不敏感，上下偏心样本可独立核验）。修复 uCenter.y = rt.height − cy×dpr（RT 实际高度，不依赖 dpr 假设）。测试 +8 条偏心断言（顶/底/上1/4/dpr2/r/rmax/lensEnd）全过；旧 lens-dpr1/1.5/2 断言同步更新为翻转语义。
- **QA 显式验证入口（app.js 注入层，仅 imm-debug=qa + 显式 sessionStorage 标记；正常页面零影响）**：
  - 「模拟启动无 WebGL（刷新）」：canvas.getContext(webgl*) → null（与设备无 WebGL 同款环境输入）→ 生产工厂分支（_initThree 抛 no-webgl → createLegacy，与运行时 context loss 共用回退）→ 诊断区「启动无WebGL验证」行（渲染模式/回退原因/motion.legacyFallback）。
  - 「开启 reduced 注入（刷新）」→「切换 reduced 模拟（运行时）」：受控 matchMedia（生产 initReduced 拿受控 mq，change 由 __tvQaSetReduced 派发 → 生产 applyReduced 300ms 淡入淡出/动态停链路与真实 OS 切换完全一致）。
  - 语义：注入层只改环境输入，生产回退/reduced 分支与实际 OS/硬件共用、不感知来源（区分 debug 注入与实际条件）。
- **测试**：js-stage6-test.mjs 110→138 断言（lens-fix 8 + qa-inject 6 + qa-panel 按钮断言扩展 + lens-dpr 3 条语义更新）；八套回归 r17 三件套全部 exit 0；node --check 全过。
- **交付同步**：源文件包 4 文件更新（app.js/starmap.js/motion.js/js-stage6-test.mjs），manifest 21 文件重生成（legacy 8F017B…/Three 9274BBCE… 不变）；handoff-stage6.md §3/§4(9,10,11)/§5/§6/§7 按实际结果更新；8767 在线文件已生效（HTTP 200 含新入口）。
- **剩余（如实）**：验收第 9 项 >32ms 帧数口径 2 轮超出（若需定位用 r9 profile 基建真实采样）；第 3/4/5/8 项真实补录；lens y 修复后 dpr≠1 偏心真实视觉核验；QA 注入入口浏览器侧一键核验（外部 GPT）；travel 20 轮级采样。


### 阶段⑥ 恢复 r11（2026-11-19：进入中 Back 幕布泄漏真实回归修复 + 交接数据更新 + QA reduced 转场可操作）

- **真实回归修复（必须修）**：普通新页角色00 Enter 后立即 browser Back，迟于 1.45s 仍有 1 个 display:block 的 .imm-curtain（body lock/overlay/inert=0 且焦点还原均正常）——exit(true) 在进入中 	lAbort 后直接 eginExitFull，后者 cinemaCurtain = makeCurtain() 覆盖旧引用，进入幕布永久残留 body。修复：替换前 emoveCurtain() 释放旧幕布（beginExitFull 与 enterCinema3D 两处对称，motion.js）。**负向验证**：临时移除修复 → 新回归测试 3 条 FAIL（幕布唯一/零残留/幂等）→ 恢复后全过。
- **popstate 换场回归测试（进入前/中/后）**：js-exit-test 块 8（进入前 popstate 无副作用；进入中段 Back → 退出全程幕布唯一 querySelectorAll 计数=1 → 完成零残留/无锁/无 inert/canvas 回宿主/相机回总览；完成后 popstate 幂等）+ js-stage6-test 块 13（幕布唯一 + 资源净计数回基线 + inTransition 导出 + QA inert 豁免）。stage6 断言 138→146。
- **QA reduced 转场中可操作（真实实测问题：.tv-qa-panel 被 setInert(true) 置 inert）**：① motion.js setInert 豁免 .tv-qa-panel（与既有 .tv-imm-debug 同构，仅显式 QA URL 下面板存在，正式页面零旁路）；② motion 只读导出 inTransition()；③ app.js QA reduced 按钮转场中点击=安排延迟切换（100ms 轮询至转场结束再派发生产 change，30s 上限），不与真实时间线竞态。stopQaPanel 复位 qaPanelCreated（幂等语义）。
- **交接数据更新（handoff-stage6.md）**：① 第 3 项：进入向 0..1400 十帧已归档（stage6-current-*）；800ms r=1282、环度 0.24、画面边界已离开画面——原曲线+Rmax×1.08 与逐帧要求冲突，§3 第 8 条偏差如实标注；② 第 4/5 项：dark 600/800/980、默认视口两底色 980 四角同色（JPEG #030409）已归档（部分转好，逐帧人眼复核留外部）；③ 第 6 项：文字无模糊标部分偏差（opacity 渐变近似）；④ 第 8 项：退出中真实 resize 1920×1080→1280×800 与清理已归档 + popstate 幕布泄漏已实测修复；⑤ 第 9 项：补第三组 stage6-1080p-visible-normal-quiet-2026-11-19.json（普通新页、不在转场时读取 UI：角色00→25→原焦点00，enter/exit/travel p95=33.3/20.7/25ms、>32ms=9/1/0——enter p95 超口径，三组并列如实、不合并、不推断归因）；⑥ 第 11 项分写启动即无 WebGL（注入实测通过 stage6-initial-nowebgl-injected-2026-11-19.json：初始 SVG1/3D0、角色00 详情可进、返回 focus SVG g、curtain/overlay/inert/lock 清零）与运行时 context loss（既有证据）；⑦ §5/§6/§7 同步。
- **回归与打包**：八套 r19 全部 exit 0（三分存 test-js-*-stage6reg-r19.*）；源文件包 4 文件同步 + manifest 21 文件重生成（legacy 8F017B…/Three 9274BBCE… 不变）；8767 在线单实例（读文件直出，新代码即时生效）。
- **剩余（如实）**：第 9 项三组口径未全过（normal-quiet enter p95=33.3 + 两组 2 轮 >32ms 帧数）；第 3/4/5/8 项逐帧人眼复核待外部；切标签页/运行时 reduced 真实逐项待归档；QA reduced 延迟切换浏览器实测待外部；lens dpr≠1 偏心核验待外部。


### 阶段⑥ 恢复 r12（2026-11-19：透镜 S=0 等价守卫 + QA reduced 即时派发 + 第四组性能证据合并）

- **可证实的冗余工作修复（非性能归因）**：starmap.js _tick/enderOnce 在 _lens 存在时无条件双 pass（离屏 RT + 全屏 quad）。等价性确认：LENS_FRAG 的 S = uStrength×(1−smoothstep(.35,.8,R/rmax))×smoothstep(0,.08,R/rmax)，R=0（smoothstep(0,.08,0)=0）、R/rmax≥.8（smoothstep(.35,.8,·)=1）、strength=0 三种情况 S=0，frag 输出 	exture2D(uTex,vUv)——同纹理同 uv，颜色与 alpha 恒等原图，该帧双 pass 为纯冗余。新增 _lensEffective() 守卫：仅 S=0 帧跳过无效 RT+quad 走单 pass（R 与 shader 一致用 max(uRmax,1)；NaN 保守按活跃双 pass）；透镜生命周期（lensBegin/lensEnd、RT 创建/释放）与活跃透镜双 pass 不变。**不写成尖峰已归因，不据此宣称性能通过**。
- **透镜守卫三态回归（stage6 块 14，+10 断言 → 156）**：R=0 单 pass（render 计数=1）、活跃（R/rmax=0.25）双 pass（=2，_tick 与 renderOnce 两处）、边界 R/rmax=0.8 单 pass / 0.79 双 pass、strength=0 单 pass、lensEnd 后 _lens=null 且 effective=false（生命周期不变）。stub CountedRenderer.render 加调用计数（纯增量，无既有断言冲突）。
- **QA reduced 取消延迟轮询（r11 轮询无法验收「转场进行中开启」）**：标记打开时即时派发生产 change（initReduced→applyReduced，转场中走 jumpToEnd 语义，与真实 OS 转场中切换完全一致），不延迟到动画完成；操作建议焦点置按钮后 Enter 键触发（避免点按快进）。已验证（外部）：转场前 reduced 模拟能走 cin-reduced、退出清零；系统真实 reduced 信号未测。
- **第四组性能证据合并（handoff 第 9 项四组并列）**：stage6-1080p-r17-20cycles-2026-11-19.{json,txt}（r17 新开 QA、GPU finish OFF、1920×1080 DPR1.1 mid/full）：90 帧校准 p95=37.5ms；20 轮资源稳定 {5,7}；**0/20 轮满足两阈值**（enter/exit 最大 p95=37.6/29.1ms、最长帧计数最大 12/6），与旧前台 19/20 组并列保留。第 9 项结论从 ⚠️ 改 ❌ 未达标（四组并列如实：仅两组 QA 前台稳定采样 p95 通过），不归因、不宣称通过。
- **popstate 复验数据并入第 8 项**：stage6-popstate-curtain-fixed-2026-11-19.json（真实 180ms 换场前/1040ms 换场后两时机 Back：幕布/overlay/inert=0、焦点回角色00）。
- **回归与打包**：八套 r21 全部 exit 0（三分存 test-js-*-stage6reg-r21.*；stage6 r20 过渡轮 156 断言全过）；源文件包 3 文件同步（app.js/starmap.js/js-stage6-test.mjs）+ manifest 21 文件重生成（legacy 8F017B…/Three 9274BBCE… 不变）。
- **剩余（如实）**：第 9 项未达标（四组口径；透镜守卫效果待真实 rAF 复测）；第 3/4/5/8 项逐帧人眼复核待外部；切标签页/系统真实 reduced 信号待归档；QA 转场中开启 reduced 浏览器实测待外部；lens dpr≠1 偏心核验待外部。


### 阶段⑥ r13（2026-11-19：最终证据落档——仅文档，无源码改动、无测试重跑）

- 仅改 handoff-stage6.md 与 progress.md；r21 八套 exit=0 与源码包 21 项逐字节核验一致维持不变，未重跑。
- **第五组性能（最终落档）**：stage6-1080p-r21-final-20cycles-2026-11-19.{json,txt}（1080p CSS/DPR1.1 Intel UHD、mid/full、GPU finish OFF、首 90 帧已完成）：基线与第 20 轮均 5几何/7纹理（资源无泄漏再证）；**0/20 轮达双门槛**——组内 enter/exit 最大 p95=41.6/33.3ms、>32ms 计数最大 12/8。**验收第 9 项仍未达标，不归因**。与旧前台 19/20 组、r17 组并列保留。
- **普通页补充**：stage6-1080p-r21-normal-2026-11-19.json（角色00→25→返回焦点00，遮罩/inert/锁清零）：enter/exit/travel p95=29.2/24.8/24.8ms、>32ms=6/1/0（enter 超 20 口径，如实并列）。
- **运行时 reduced 转场中实测（替换「待实测」）**：stage6-reduced-during-transitions-injected-2026-11-19.json——QA 即时事件在进入/退出进行中分别跳到正确终态（jumpToEnd），退后清零+焦点恢复；**系统真实 reduced 信号、切标签页仍未实测**（如实保留）。
- **进入中真实 context loss 实测（第 11 项运行时丢失补充）**：stage6-contextloss-during-enter-2026-11-19.json——进入约 610ms 真实上下文丢失 → 回退 SVG，旧 GL/幕布/inert/锁清理通过。
- handoff 更新：第 9 项五组并列（结论仍 ❌ 未达标）、第 8 项 reduced 转场中实测、第 11 项进入中丢失、§6 剩余项（次轮建议限真实设备性能定位）、§7 证据索引 +4 文件；旧证据、偏差（800ms 边界/文字无模糊/普通页口径）全部保留。
