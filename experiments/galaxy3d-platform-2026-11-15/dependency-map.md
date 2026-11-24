# 3D 银河整体改版 — dependency-map（阶段①基线）

> 生成：2026-11-15 · 会话：Trace & Emergence Lab 3D 银河整体改版
> 完整规格：task-spec.txt（与用户上传字节一致，作为唯一规格索引）

## 1. 文件依赖（浏览器加载顺序）

```
index.html
├── /style.css
├── /vendor/three.min.js      ← 新增（本地化 Three.js r128 核心，暴露 window.THREE）
├── /app.js                   ← 定义 TV、TV.StarMap 使用方、TV.label/TV.roleShort 等
├── /starmap-legacy.js        ← 新增（原 starmap.js 字节不变改名；定义 TV.StarMap 旧实现）
├── /starmap.js               ← 重写（3D 银河总览 + 导航 + 回退包装层；覆盖 TV.StarMap）
├── /table.js                 ← 探索页使用 TV.StarMap.create/render
├── /role.js                  ← TV.views.role.render（详情内容，行为不变）
├── /card.js                  ← TV.views.card.render（行为不变）
├── /sources.js
└── /motion.js                ← 转场/参数/perf/physics；已最小接线（legacyFallback、tier mid）
```

## 2. 对外接口契约（规格要求保持，阶段①实现状态）

| 接口 | 契约 | 阶段①状态 |
|---|---|---|
| `TV.StarMap.create(container,{onSelect})` | 返回星图实例 | 3D 实例；无 WebGL 自动回退 legacy 包装实例 |
| `map.render(network,{filterRoles,matchCount})` | 渲染网络 | 3D 完整实现（数据星/星尘/星云/光丝/图例/0 匹配） |
| `map.setSelected(role)` | 选中角色 | 3D 实现（细环跟随） |
| `TV.motion` 全接口 | enter/exit/replay/… | 保持不变；新增 `setLegacyFallback/legacyFallback` |
| `map._nodes[role]`（旧内部依赖） | motion.js 读取 | 3D 提供轻量代理（getBoundingClientRect=投影 rect、querySelector 伪装票色、focus） |
| `map.canvas` | 旧 DOM 面板元素 | 3D 同结构（.starmap-canvas div 内含 .starmap-gl canvas） |
| `map.zoom` | 旧缩放语义 | 3D 映射为相机距离（1 + (118-dist)·0.012，钳位 0.55–3.2） |
| `map.prepareCinematic/applyCinematic/finishCinematic` | 旧转场驱动 | 3D 过渡兼容实现（镜头飞近/拉回+景深聚焦）；阶段③由新时间线替换 |
| `map.beginFocus/endFocus` | 旧聚焦接口 | 3D 未实现（阶段③随转场重做）；legacy 回退路径包装为禁用空实现 |
| `TV.StarMap.CIN_BAND_SD` | 旧常量 | 保留（legacy 内部使用） |

## 3. 后端接线

- `src/trace_viewer.py`：`STATIC_WHITELIST` 增加 `starmap-legacy.js`、`vendor/three.min.js`（后者经 `_static` 以子目录名精确匹配，无目录穿越风险）。`STATIC_DIR` 为 `src/viewer_static/`，故 vendor 目录位于 `src/viewer_static/vendor/`。
- `test_trace_viewer_network.py::test_static_whitelist_files`：以 index.html 引用集 ⊂ 白名单自动覆盖新增引用，未改动。

## 4. 测试依赖（Node 环境 = 无 WebGL → 必然回退路径）

| 测试 | 覆盖变化 |
|---|---|
| js-bootstrap-test | 加载顺序加 starmap-legacy.js |
| js-channel-test | 同左；沉浸/退出等待时长兼容 300ms 回退淡入淡出 |
| js-motion-test | 第 2 节改写为回退禁用语义（拖动禁用/点击仍进/合成 click 抑制一次/pointercancel/多指针/隐藏清理/静止/减少动态/旧聚焦接口空实现）；第 3 节显式 `setLegacyFallback(false)` 继续验证旧转场逻辑（阶段③替换） |
| test_trace_viewer*.py | 未改（白名单测试自动通过） |

## 5. 关键设计决定与假设（保守记录）

1. **布局槽位**：4096 个固定种子槽位（mulberry32(20261115)，与数据 seed 无关）；角色 → 槽位 `(roleIndex·977) mod 4096`（互质全置换，编号相邻不聚）。18% 槽位为中心隆起（r=13·u^0.62、θ 均匀、盘厚），82% 为旋臂盘（规格公式，θ 噪声 clamp ±2.2σ）。
2. **角色星世界尺寸**：核心半径 = 0.30·(1+min(m,8)·0.109)（保持 r=3.2+min(m,8)·0.35 相对关系，仅缩放）；点精灵直径 = 6.5×核心（防近距超点尺寸上限）。
3. **筛选淡化**：规格「任一端被筛选淡化 → 边 alpha 0」（外部核对确认），render 与 hover 边均按此实现。
4. **旧转场兼容（阶段①）**：旧 motion.enter/exit 时间线仍运行；3D 的 applyCinematic 实现镜头飞近/拉回与景深聚焦，黑洞幕布仍由 motion 的 DOM 层绘制（阶段③整条替换为新时间线与光子环）。**旧彩色吸积盘光环在阶段③删除前仍存在**，属已计划的过渡状态。
5. **面板**：删除「布局（拖动）」组；保留电影转场（旧参数语义，文案标注阶段③更新）、性能采样；新增「3D 银河」状态组。travelMs/光丝强度/转场模式滑杆与集中 CINEMA 参数推迟到阶段③/④（motion.params 尚不存这些键）。
6. **tier 三档**：motion 端已接受 `mid`（effTier/setParam/初始化读取）；3D 星尘 9000/5200/2200、dpr 上限 2/1.5/1、星云 6/3 片按档生效。**首 90 帧实测自动定档是阶段⑥内容**，当前 autoTier 仍为冷启动低档。
7. **帧率**：真实时间节流——交互/转场/采样/首 90 帧校准 = 60fps，空闲（含缓慢自转）= 30fps，不依赖刷新率；模拟时间每 rAF 推进，闪烁相位连续。校准窗口 `render()` 后重置 90 帧。
8. **运行时 WebGL 上下文丢失**：当前仅停止渲染并提示（刷新回退）；**动态重建/自动切换 legacy 与完整 dispose 审计是阶段⑥待办**，未宣称已回退。
9. **回退路径**：starmap-legacy.js 文件内容不改；包装层覆盖 `_dragTo/_endDrag`（禁用物理拖动，physics 实例仍创建供兼容）、`beginFocus/endFocus`（禁用旧聚焦）、隐藏「布局（拖动）」面板组、`TV.motion.setLegacyFallback(true)`（转场 300ms 淡入淡出，含 enter 与 exit）。回退时在 `container.dataset` 写 `renderMode="legacy-fallback"` 与 `fallbackReason`，并附加可见的 `.map-fallback-note` 提示（原因 + 控制台指引）。
10. **vendor 路径统一（外部核对修正）**：Three.js 唯一存放位置为 `src/viewer_static/vendor/three.min.js`（`STATIC_DIR` 即 `src/viewer_static/`，白名单键 `vendor/three.min.js` 经 `_static` 以 `STATIC_DIR/name` 精确读取；白名单为固定键字典，无目录穿越、不开放任意目录）。已用 curl 实测 `/vendor/three.min.js` 返回 200、603445 字节、SHA256 与本地文件一致。
11. **工厂诊断（不吞错误）**：`TV.StarMap.create` 三态显式诊断——(a) `window.THREE` 缺失 → console.warn + 回退（原因注明 vendor 脚本 404/失败）；(b) THREE 存在但构造异常 → console.error 输出完整错误（错误消息含 webgl/context 判定为设备环境问题走 warn，否则按代码异常 error），页面附可见原因；(c) 成功 → `container.dataset.renderMode="three3d"`，面板「3D 银河」组显示「渲染模式：3D 银河（WebGL）」，供只读核对一眼确认 canvas 银河而非 SVG 回退。另：mock-THREE 冒烟（`.deepworks/tmp/mock-three-check.mjs`，非交付物）在 Node 中跑通 3D 构造/渲染/筛选/生命周期全链路，排除 JS 层异常；真实 WebGL 渲染与 shader 编译仍留外部真实浏览器验证。
12. **规格矛盾处置**（用户已裁决）：Esc 优先安全取消/退出并清理，空格/点击快进；清晰文字优先，不给文字 blur，文本过渡用 opacity/位移并列偏差；静态无动机闪烁禁令与允许微幅星光以克制、减少动态全禁为准（数据星 ±8%、星尘 ±15%、reduced 全禁）。

## 6. 阶段①修改文件清单

- 新增：`src/viewer_static/starmap-legacy.js`（原 starmap.js 字节不变）、`src/viewer_static/vendor/{three.min.js,README.md}`、`experiments/galaxy3d-platform-2026-11-15/`
- 重写：`src/viewer_static/starmap.js`
- 修改：`src/viewer_static/index.html`（脚本顺序）、`src/trace_viewer.py`（白名单）、`src/viewer_static/style.css`（星图背景新色板+3D 样式追加）、`src/viewer_static/app.js`（图例文案）、`src/viewer_static/motion.js`（legacyFallback、tier mid、exit 回退分支）
- 测试：`tests/js-bootstrap-test.mjs`、`tests/js-channel-test.mjs`、`tests/js-motion-test.mjs`

## 7. 不动清单

- 研究规则/模拟代码（information_feedback 等）、冻结数据、research 报告；`role.js/card.js/sources.js/table.js` 行为；legacy 文件内容；`.gitignore`；未 commit/push（本轮禁止）。

---

## 阶段② 增量（2026-11-15）

### 8. 详情场景接口（starmap.js 新增，motion.js 消费）

| 接口 | 契约 |
|---|---|
| `map.inDetail()` | 是否详情模式 |
| `map.enterDetail(role, {slotX, slotY, safeRight})` | 进入静态详情：聚合邻居、排布、setViewOffset 对齐槽位、微动/流光、非邻居虚化 |
| `map.exitDetail()` | 恢复原位/相机/总览元素，清除 setViewOffset |
| `map.setDetailSlot(x, y)` | resize 时重设槽位对齐（setViewOffset） |
| `map.setDetailFrameCb(cb)` | 每帧导出 `{role, hover, star, neighbors[]}`（邻居投影 + count/incoming/outgoing），供 motion 更新 DOM 标签 |
| `map.setDetailNeighborCb(cb)` | 邻居点击回调（阶段②直接切换，阶段④滑行接口） |
| `map._detail` | 内部状态：`{role, idx, star, neighbors[{role,count,incoming,outgoing,dir,radius,base,pos,period*,amp*,phase*}], savedCam, baseAz, baseEl, right, starMicro}` |

### 9. 阶段②关键设计决定

1. **邻居聚合**：`_aggregateNeighbors` 遍历 `network.edges`（原始记录），按 sender/receiver 与 role 直接相连聚合 `outgoing/incoming/count`；当前 edge 对象无 count/round 字段 → 用实际记录计数，禁止造数。t0 无 edges → 邻居为空（`enterDetail` 仍可进入，仅显示被点星 + 远景银河）。
2. **邻居排布**：斐波那契球面（`π(3−√5)`）方向映射到相机右向量正半空间（屏幕右半球）；半径 `DETAIL.neighborRadiusMax − (max−min)·norm`（强度高→近，[5,11]）；投影落入左列矩形 + `safeMarginPx` 时沿径向向外推（最多 8 次迭代）。
3. **槽位对齐**：`camera.setViewOffset(w, h, w/2−sx, h/2−sy, w, h)` 让被点星（lookAt 目标）投影到槽位中心，不改透视；resize 重测（`setDetailSlot`）。Three r128 正 offset 使相机前方中心点投影往负（左/上）方向移，故须取反——已用真实 Three 投影验证误差≈0（`.deepworks/tmp/verify-viewoffset.mjs`）。被点星微动叠加在基准上（呼吸感），口径见 progress 阶段②矛盾记录。
4. **详情相机**：`DETAIL.camDist=26`、仰角 6°、lookAt 被点星；dolly/平移/双击复位在详情禁用，拖动旋转限 ±25°/±15°、松手 1.2s 回中（`_clampDetailOrbit` + `_tick` 回中分支）。
5. **详情渲染**：`uDetail` uniform + `aNeighbor` attribute——非邻居（非被点星/非邻居）alpha ×0.55（叠加景深 alphaK ≈0.25）；`uFocusRange=10`、`uBokehMax=1.6`、焦点跟随被点星微动；总览光丝/星云隐藏，星尘保留远景。
6. **流光**：`_buildStream` 每个邻居 `min(count,3)` 光点，沿主方向（outgoing≥incoming ? role→neighbor : neighbor→role）2.4s/段移动；仅高/中档 + 非 reduced。
7. **motion 分派**：`enter` 判 `typeof map.enterDetail === "function" && !legacyFallback` → 静态详情，否则旧 legacy 路径（300ms 淡入淡出 + 旧电影时间线，后者阶段③替换）；`exit` 判 `origin.detail3d`。
8. **canvas 搬移**：`mountDetailCanvas`（搬入 `.imm-stage` + `_resize` 全屏）→ `unmountDetailCanvas`（搬回原宿主 + `raf` 延迟 resize 等布局重算）。`_updateProjections` 改用 `geo.attributes.position.array`（渲染位置）为投影权威，并显式 `camera.updateMatrixWorld()`。
9. **标签**：前 12 邻居名字标签（`TV.roleShort`，12.5px/600）+ 连线标签（`<sender短名> → <receiver短名> · tN · M 条消息`，双向两行）；>12 悬停出名字（map `hoverRole` 经 frameCb 驱动）。DOM 标签 pointer-events:none，不挡 canvas 交互。
10. **可读性修正**：`roleCoreR` 0.42、shader `coreR` 0.20 + 核心 alpha 1.0、halo 0.28（不过曝）；A/B CSS 变量 `#eaf0fb`/`#5f9dff`；星尘 `GALAXY.dustSizeMin/Span` `0.6/1.0`、`dustAlphaMin/Span` `0.06/0.24`；旋臂噪声 ×0.72。

### 10. 阶段②修改文件清单

- 重写/新增：`src/viewer_static/starmap.js`（详情模式 + 可读性）、`src/viewer_static/motion.js`（静态详情分派 + 详情 overlay）、`src/viewer_static/style.css`（详情样式 + 票色）
- 新增测试：`tests/js-detail-test.mjs`（mock-THREE 详情全链路）
- 测试更新：`tests/js-motion-test.mjs`（第 3 节注释，语义不变）

### 11. 阶段②测试依赖

- `js-detail-test.mjs`：mock THREE（含 `setViewOffset/clearViewOffset/updateMatrixWorld`）使 3D 详情全链路在 Node 执行，验证聚合/排布/setViewOffset/微动/流光/exit 恢复/motion 静态详情；真实 WebGL/shader 留外部浏览器。
- `js-bootstrap` / `js-channel` / `js-motion`：legacy 路径保持不变，均通过（`js-motion` 第 3 节仍测保留的 legacy 旧时间线）。

