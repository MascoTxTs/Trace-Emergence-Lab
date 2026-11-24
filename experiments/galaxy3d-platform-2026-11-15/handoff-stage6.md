# 阶段⑥交付交接（handoff-stage6）

日期：2026-11-19。项目：`C:/Users/lenovo/Desktop/s/Trace-Emergence-Lab`（银河3D查看器：**固定银河排版**——mulberry32 固定种子旋臂布局，位置仅为排版、与数据无关；星点=角色、连线=该轮实际消息，非力导向布局）。
约束遵守：未 commit/push/发布；未新增依赖（仅既有 Three r128）；`starmap-legacy.js` 原文零改动（见 manifest 同行哈希与历史一致）；核心/冻结数据未改。

## 1. 最终状态

- 测试：八套 JS 测试全部 exit 0；stage6 107 断言（含阶段⑥全部真实值断言：curtain 限频 4 条 + lens dpr 三档 6 条），总计 539 断言全绿。日志：`stage6-2026-11-18/test-js-*-test-stage6reg-r9.{out,err,exit}`。**stub/Node 通过不等同真实视觉/性能通过**，分界在 §4/§5 如实标注。
- 本地查看器：`python src/trace_viewer.py`（127.0.0.1:8767）；QA 入口：`http://127.0.0.1:8767/?imm-debug=qa#/seed/2`（仅显式 URL 加载，只读诊断 + 20 轮基线按钮 + 真实 WEBGL_lose_context 按钮 + WebGL 环境行 + curtain 真实计时行；enter/exit/travel 三种真实转场采样保留展示）。
- 源文件包：`stage6-2026-11-18/stage6-source-package/`（21 文件 + `manifest.sha256`；Three r128 本地固定 `viewer_static/vendor/three.min.js`，SHA256 `9274BBCE…A2C1CE2`，MIT，运行时零 CDN）。包已含 r7 修复（幕布限频/conic、lens DPR）后的最新源码。

## 2. 一页参数表（规格第十四节全部集中参数，源码实际值与位置）

### 2.1 CINEMA 转场集中参数（[motion.js](src/viewer_static/motion.js#L28-L60) `var CINEMA`）

| 参数 | 实际值 | 含义（时间点按 enterMs/exitMs 比例缩放） |
|---|---|---|
| enterMs / exitMs / travelMs | 1400 / 1100 / 520 | 进入/退出/跳转总时长（默认） |
| pressMs | 120 | 0–120 被点星按压 scale 0.92→1 |
| flyEndMs | 520 | 0–520 镜头弧线飞近（方位 +14°、距星 9、focusRange 400→10） |
| collapseStartMs / collapseEndMs | 360 / 480 | 被点星坍缩（easeInCubic、亮度 ×2.2 后归零） |
| holeStartMs / holeEndMs | 380 / 940 | 黑洞幕布扩张（cubic-bezier(0.6,0,0.2,1)） |
| holdMs | 80 | 940–1020 全黑停顿（黑场下换场） |
| revealStartMs / revealMs | 1020 / 380 | 从详情槽位径向揭开（羽化 120px、无光环） |
| contentStartMs | 1180 | 内容浮现起点（左列 60ms 错开、邻居按距离 40ms 错开） |
| ringThicknessPx / ringGlowPx / ringGlowAlpha / ringAsymmetry | 2 / 16 / 0.10 / 0.45 | 光子环厚度（CSS px）/ 辉光宽 / 辉光 alpha / 亮暗不对称（亮 1.0→暗 0.55） |
| ringColor / ringGlowColor / ringBrightDirDeg | #fff3dc / #ffd9a0 / -90 | 环色 / 辉光色 / 亮侧固定方向 |
| lensStrength / swirlRad | 0.32 / 0.30 | 引力透镜强度 / 漩涡弧度系数（规格第七节公式 S、φ） |
| bgDeep / bgMid | #03040a / #0a0d22 | 最深背景 / 视窗偏上渐变色 |
| approachDistance / focusRange / bokehMax | 9 / 10 / 1.6 | 飞近距离 / 焦距 / 离焦圈上限 |
| neighborRadius / neighborLabelMax | [5, 11] / 12 | 邻居半径区间（强度归一化 lerp）/ 带标签邻居上限 |
| twinkleAmp | { dust 0.15, role 0.08 } | 闪烁幅度（星尘/数据星） |
| idleSpinDegPerSec / idleSpinDelayMs | 0.6 / 4000 | 空闲自转速度 / 启动延迟（交互停 1.2s 后恢复：`idleResumeDelayMs` 1200） |
| filamentAlpha | 0.07 | 光丝总览 alpha（悬停 0.85：starmap.js `filamentAlphaHover`） |
| easings | fly (0.22,1,0.36,1) / hole (0.6,0,0.2,1) / travel (0.65,0,0.35,1) | 三段缓动 |
| exitFadeMs / exitCollapse(160–420) / exitHold(420–480) / exitHole(480–860) / exitStarReturnMs / exitCamera(760–1100) | 260 / — / — / — / 820 / — | 退出反向时间轴（规格第十节） |
| shortMs / reducedMs / ffMs | 450 / 300 / 150 | short 模式 / reduced·legacy 降级 / 快进补间 |
| staggerMs / neighborStaggerMs / revealFeatherPx / holeCornerMargin | 60 / 40 / 120 / 1.08 | 内容错开 / 邻居错开 / 揭开羽化 / Rmax 最远角系数 |

### 2.2 GALAXY/DETAIL 银河与详情参数（[starmap.js](src/viewer_static/starmap.js#L172-L216) `var GALAXY`/`var DETAIL`）

| 参数 | 实际值 | 位置与含义 |
|---|---|---|
| 布局 | 3 旋臂、r=60·u^0.62（中心隆起 18%）、mulberry32 固定种子 | starmap.js `layoutGalaxy`（L128-138）；确定性、与数据 seed 无关 |
| dustCountHigh / Mid / Low | 9000 / 5200 / 2200 | L182；星尘数按档位（QA/20 轮固定 mid=5200） |
| nebulaHigh / nebulaLow | 6 / 3 | L183、L552；星云贴片数（high/mid=6、low=3；规格 6–9 片取下限），尺寸 30–70 单位 fbm 256² 贴片、additive、alpha≤0.05（**非全屏 quad**） |
| filamentColor / filamentAlpha / filamentAlphaHover | 0x9fb4d9 / 0.07 / 0.85 | L180；光丝色/总览/悬停 alpha |
| focusRangeOverview / focusRangeNear / bokehMax | 400 / 10 / 1.6 | L186；景深焦距（总览/近焦）与离焦上限 |
| approachDistance / approachAzOffsetDeg | 9 / 14 | L187；进入飞近距离/方位偏移 |
| camDist（详情） | 9 | L201；详情相机距被点星 |
| neighborRadiusMin / neighborRadiusMax / neighborLabelMax | 5 / 11 / 12 | L206/L208；邻居排布半径与标签上限 |
| microAmpMin / microAmpMax / microScreenDriftPx | 0.18 / 0.32 / 60 | L210/L215；Lissajous 微动振幅（**偏差项**：替代规格 0.5–1.1，阶段④ r5 定）/ 屏幕漂移上限 |
| idleSpinDegPerSec / idleSpinDelayMs / idleResumeDelayMs | 0.6 / 4000 / 1200 | L172；空闲自转 |
| 微动周期 | 7–13s、相位各自 | starmap.js 详情构建；呼吸光晕 3–5s |

### 2.3 显示偏好与面板滑杆（[starmap.js](src/viewer_static/starmap.js#L3139-L3193)，localStorage 持久）

- 滑杆（默认 `enterMs 1400 / exitMs 1100 / travelMs 520 / ring 1 / dust 1 / filament 1 / tier auto / cinema full`，L3193）：进入时长、退出时长、跳转时长、光环强度、星尘密度、光丝强度、质量档、转场模式（full/short/off）。
- 阶段⑥定档：首 90 帧真实未截断 rAF 间隔定初档（`_calibRemaining`，隐藏/调试冻结排除、长帧诚实计入）；此后 `adaptAutoTier` 升降；手动 tier 优先；交互与三种转场 60fps、空闲 30fps、页面隐藏暂停（`_ensureLoop`）。

## 3. 偏差与保守假设（brief 明示保留 + 如实新增）

1. 文字清晰度以 opacity 渐变近似（CSS 墙钟推进，不锁 rAF；`?imm-debug=cinema` 已明示）。
2. 微动振幅 0.18–0.32 替代规格 0.5–1.1（阶段④ r5 定，见 §2.2）。
3. 线标签取可见线段中点。
4. CSS 调试墙钟限制（精确取证需 WAAPI，未做）。
5. **r7 幕布绘制实现变更（如实记录）**：光子环由 128 段逐段 stroke 改为 `createConicGradient` 单次 stroke（16 stop 精确采样同一 (cos+1)/2 亮度包络，亮 1.0→暗 0.55、.45 不对称、2 CSS px、方向与色值不变；无 conic 支持环境回退逐段绘制）。视觉目标一致，**实现变更后真实视觉待复测（§4 第 3/4 项）**。
6. **lens 坐标两步修复（如实记录）**：① r9 DPR 单位统一（uRes 物理像素 vs CSS 坐标，×dpr）；② r10 y 轴翻转（LENS_FRAG p=vUv*uRes 为底部原点，lensUpdate 收 CSS 顶部原点 cy；按 RT 实际高度翻转 uCenter.y）。RT 中心样本对 y 翻转不敏感（上下偏心样本才可独立核验）；dpr≠1 真实视觉核验待外部。
7. **性能验收部分达标**（§4 第 9 项、§5）：两组 QA 前台 p95 全过；第三组普通新页 enter p95=33.3 超口径；>32ms 帧数口径 40 轮中 2 轮超出（首用轮/孤立长帧），阈值未改动。
8. **进入向 800ms 帧画面边界偏差（如实标注）**：`stage6-current-*` 进入向逐帧归档中 800ms 帧幕布半径 r=1282、环度 0.24，画面边界已离开画面（Rmax×1.08 外扩）——原曲线与逐帧序列要求的冲突，作为设计偏差记录，未改动曲线。

## 4. task-spec 第十六节 12 项逐条验收（严格对应原文；真实/stub 分界如实标注，仅 stub 未真实不整体✅）

1. **总览（旋臂可见/中心隆起/A·B 一眼可分/星尘不混淆）** — ✅ 真实通过。阶段①外部真实验收（2026-11-15，progress 归档；含图例与星尘核对缺陷修复）。
2. **旋转、缩放、双击复位顺滑无过冲、拾取误差 <6px** — ✅ 真实通过。阶段①–②外部真实验收（轨道相机/惯性衰减/复位/拾取半径）。
3. **进入时间线逐帧截图 t=0/200/400/600/800/940/1020/1200/1400ms** — ⚠️ **部分**。退出向关键帧真实复核通过（外部实拍序列 `stage5-r2-white-*.jpg` t≈200–1100 + brief 确认）；**进入向 0..1400 十帧已真实归档**（`stage6-current-*`）。**偏差如实标注**：进入向 800ms 帧幕布半径 r=1282、环度 0.24，画面边界已离开画面——原曲线 + Rmax×1.08 外扩与逐帧序列要求的冲突，作为设计偏差记录（未改动曲线），详见 §3 第 8 条。
4. **光环亮度全程单调、无彩色** — ⚠️ 部分转好。亮度包络 (cos+1)/2 数学断言（stub）+ 白底实拍（阶段⑤）；**r7 conic 重写后光环帧已真实归档**（`stage6-current-*` dark 600/800/980）；逐帧人眼复核留外部。
5. **页面背景 #fff 与 #111 均被完整吞没** — ⚠️ 部分转好。白底真实通过（`stage5-r2-white-*.jpg`）；**#111 底已真实归档**：`stage6-default-*` 默认视口两底色 980 四角同色（JPEG #030409，canvas 覆盖实际视口）；逐帧人眼复核留外部。
6. **详情（被点星持续微动/连线跟随/标签数值正确/点连线跳转/文本模糊过渡/无布局跳动）** — ⚠️ **部分（文字无模糊为偏差）**。微动/连线跟随/标签数值（edge count 聚合）/点连线跳转/无布局跳动真实通过（阶段④–⑤外部验收）；**文本「模糊过渡」子项为部分偏差**：实现为 opacity 渐变近似、无真实 blur（§3 第 1 条既有偏差），如实标注。
7. **退出反向且 ≤1100ms，状态与焦点精确还原** — ✅ 真实通过。阶段⑤r3 真实退出关键帧+原焦点还原复核；`stage6-contextloss-focus-fixed-2026-11-19.txt` 再证回退场景（回退→render 重建→Enter→返回真实 focus g、aria-label 正确、isConnected=true）。
8. **打断（Esc/连点/resize/切标签页/运行时开启减少动态均不卡死不残留）** — ⚠️ **部分**。stub 矩阵全绿（stage6 套件：300ms 降级/动效全停/运行时变化恢复/full-short-off 交叉/resize/隐藏/连点/Esc/popstate/惯性清理/独立 origin 快照 + r11 popstate 换场回归）；真实已验：Esc 打断（阶段⑤ 600ms 复核）、真实 context loss（第 11 项）、**退出中真实 resize 1920×1080→1280×800 与清理已归档**、**进入中 browser Back 幕布泄漏已实测并修复**（r11）+ **真实复验通过**（`stage6-popstate-curtain-fixed-2026-11-19.json`：真实 180ms 换场前/1040ms 换场后两时机 Back，均幕布/overlay/inert=0、焦点回角色00）；**运行时 reduced 模拟已实测**（`stage6-reduced-during-transitions-injected-2026-11-19.json`：QA 即时事件在进入/退出进行中分别触发，均跳到正确终态（jumpToEnd），退出后清零+焦点恢复）；**系统真实 reduced 信号与切标签页仍未实测**（如实保留）。
9. **1080p 中档进入/退出 rAF p95≤20ms、>32ms 帧 ≤2** — ❌ **未达标（多组并列如实：仅两组 QA 前台稳定采样 p95 通过；r17 新开 QA 组与 r21-final 组均 0/20 轮达双门槛）**。真实前台 CSS 1920×1080 / DPR≈1.1 / mid+full / GPU finish OFF，真实 rAF（真实转场时长播放，未冻结；旧 41.6/33.5 证据保留于 `stage6-1080p-20cycles-preview-closed-2026-11-19.txt`）：
   - 第一组（`stage6-visible-stable-result-2026-11-19.json`，稳定前台、真实 90 帧校准后）：max enter p95=16.7ms / max exit p95=12.5ms（均 ≤20 ✅）；第 1 轮 enter >32ms 5 帧（首用轮，超出 ≤2 ❌），其余轮次零散 0–2 帧。
   - 第二组（`stage6-1080p-visible-ready-formal-2026-11-19.json`，等真实 90 帧完成后刷新首进）：max enter p95=12.5ms / max exit p95=8.4ms（✅）；除第 19 轮 exit 有 3 帧 >32ms（孤立长帧，超出 ≤2 ❌）外，其余 19 轮完整通过（0 帧 >32ms）。
   - 两组 p95 均 ≤20 达标；>32ms 帧数口径 40 轮中 2 轮超出（首用轮 enter 5 帧、孤立轮 exit 3 帧）。阈值未改；GPU probe 组只用于诊断、不作为验收；不推断归因。
   - 第三组（`stage6-1080p-visible-normal-quiet-2026-11-19.json`，普通新页、不在转场时读取 UI：角色00→25→原焦点00）：enter/exit/travel p95=33.3/20.7/25ms、>32ms 帧=9/1/0——**enter p95=33.3 超 20 口径**（普通新页与 QA 前台稳定采样环境差异，如实并列三组数据、不合并口径）。
   - 第四组（`stage6-1080p-r17-20cycles-2026-11-19.{json,txt}`，r17 新开 QA、GPU finish OFF、1920×1080 DPR1.1 mid/full）：90 帧校准 p95=37.5ms；20 轮资源稳定 {5,7}；**0/20 轮满足两阈值**——enter/exit 最大 p95=37.6/29.1ms、最长帧计数（>32ms）最大 12/6。与旧前台 19/20 组（preview-closed）并列保留；不归因、不宣称该组通过。
   - 第五组（`stage6-1080p-r21-final-20cycles-2026-11-19.{json,txt}`，最终落档：1080p CSS/DPR1.1 Intel UHD、mid/full、GPU finish OFF、首 90 帧已完成）：基线与第 20 轮均 {geometries:5, textures:7}（资源无泄漏再证）；**0/20 轮达双门槛**——组内 enter/exit 最大 p95=41.6/33.3ms、>32ms 计数最大 12/8。**验收第 9 项仍未达标，不归因**。
   - 补充组（`stage6-1080p-r21-normal-2026-11-19.json`，普通页、非转场时读取 UI：角色00→25→返回焦点00）：遮罩/inert/锁清零；enter/exit/travel p95=29.2/24.8/24.8ms、>32ms 帧=6/1/0（enter p95 超 20 口径，如实并列）。
   - **多组并列如实**（环境/读取方式不同，不合并口径、不作尖峰归因）：仅两组 QA 前台稳定采样 p95 达标；新开 QA 组、r21-final 组 0/20 与普通新页两组 enter p95 超口径。阈值未改；GPU probe 只用于诊断、不作为验收。
10. **连续进出 20 次 geometries/textures 回到初值** — ✅ 真实通过（两组再证）。`stage6-visible-stable-result-2026-11-19.json` 与 `stage6-1080p-visible-ready-formal-2026-11-19.json`：两组基线（首次进入前）均 {geometries:5, textures:7}，20/20 轮全程 {5,7}，末轮=基线（幕布/conic 优化后仍无泄漏）。
11. **无 WebGL 时回退可用** — ✅ 真实通过（**启动即无 WebGL** 与 **运行时 context loss** 两条路径分别核验）。
    - **运行时丢失（context loss）**：`stage6-contextloss-focus-fixed-2026-11-19.txt` `RESULT-CONTEXTLOSS` 全过（proxyRenderOk/proxySelectOk/proxyFocusOk/threeCanvasRemoved/legacyCanvasUsable/fallbackDone）；外部持有的 map 接口 render/filter/select/focus/destroy 回退后可用（阶段⑥ r5 代理逐次同步 _nodes/_nodeIndex）；legacy 原文未动。**进入中真实丢失已实测**：`stage6-contextloss-during-enter-2026-11-19.json`——进入约 610ms 真实上下文丢失 → 回退 SVG，旧 GL/幕布/inert/锁清理通过。
    - **启动即无 WebGL（注入实测通过）**：`stage6-initial-nowebgl-injected-2026-11-19.json`——「模拟启动无 WebGL（刷新）」注入后刷新：初始 SVG=1/3D=0（createLegacy 工厂分支），角色00 详情可进，返回后 focus SVG `g`、curtain/overlay/inert/lock 均清零。注入层只改环境输入（getContext(webgl*)=null），与设备无 WebGL 共用生产分支（_initThree 抛 no-webgl → createLegacy），生产代码不感知来源。
12. **星的 role/vote/m 与 network 一致、标签数值可追溯** — ✅ 真实通过。阶段④–⑤外部验收（条数由 edges count 聚合优先、t 取 network.t、票/m/k 与 network 一致）+ 八套测试持续断言。

**小结**：12 项中 6 项真实通过（1/2/7/10/11/12），5 项部分（3/4/5/6/8：3/4/5/8 均真实已归档证据待外部逐帧复核、6 的文本模糊为 opacity 近似偏差；8 的 popstate 泄漏已实测修复+复验、运行时 reduced 转场中已实测），1 项未达标（9：性能，多组并列如实——仅两组 QA 前台稳定采样 p95 达标，r17 新开 QA 组与 r21-final 组 0/20 轮达双门槛、普通新页两组 enter p95 超口径）。次轮建议：限真实设备性能定位。

## 5. 真实性能：实测形态（两组新证据；勿推断归因）

**优化后实测（r7 幕布限频/conic + r9 lens DPR 之后，真实前台 CSS 1920×1080 / DPR≈1.1 / mid+full / GPU finish OFF）**：
- 优化前对照（保留）：max enter p95=41.6ms / exit p95=33.5ms、19/20 轮 p95>32（`stage6-1080p-20cycles-preview-closed-2026-11-19.txt`）；更早版本见 `stage6-1080p-20cycles-texture-initialized-2026-11-19.txt`。
- 第一组（稳定前台，`stage6-visible-stable-result-2026-11-19.json`）：enter p95 8.2–16.7ms、exit p95 4.2–12.5ms（p50 恒 4.2ms）；第 1 轮 enter >32ms 5 帧，其余轮次 0–2 帧。
- 第二组（真实 90 帧校准完成后刷新首进，`stage6-1080p-visible-ready-formal-2026-11-19.json`）：enter p95 4.5–12.5ms、exit p95 4.2–8.4ms；除第 19 轮 exit 3 帧 >32ms 外其余 19 轮 0 帧。
- 第三组（`stage6-1080p-visible-normal-quiet-2026-11-19.json`，普通新页、不在转场时读取 UI：角色00→25→原焦点00）：enter/exit/travel p95=33.3/20.7/25ms、>32ms 帧=9/1/0。**enter p95=33.3 超 20 口径**——与两组 QA 前台稳定采样环境不同（普通新页），如实并列三组、不合并口径、不推断归因。
- 第四组（`stage6-1080p-r17-20cycles-2026-11-19.{json,txt}`，r17 新开 QA、GPU finish OFF、1920×1080 DPR1.1 mid/full）：90 帧校准 p95=37.5ms；20 轮资源稳定 {5,7}；**0/20 轮满足两阈值**——enter/exit 最大 p95=37.6/29.1ms、最长帧计数（>32ms）最大 12/6。与旧前台 19/20 组并列保留；不归因、不宣称通过。
- p95 口径两组全部 ≤20ms；>32ms 帧数口径 40 轮中 2 轮超出（首用轮 enter 5 帧、孤立轮 exit 3 帧）。
- GPU probe 组只用于诊断（量化真实 GPU 帧耗），不能作为验收；幕布真实计时 avg≈0.04ms×draws（QA curtain 行）。
- **归因不推断**：首用轮长帧与孤立长帧无该帧级 profile 数据，本轮静态源码检查（measureDetailSlot/getBoundingClientRect 均一次性调用、幕布已限频、矩形缓存已有）未发现可证实的每帧冗余工作；按约束不做投机修改、不调阈值/冷启动采样/rAF 定义/动效。

**每帧渲染负载（源码事实，非估计）**：角色星=network 节点数（seed2 为 120 个角色）单 BufferGeometry Points；星尘 mid 档 5200 点（加法混合）；星云 mid 档 6 片 30–70 世界单位 fbm 贴片（additive、alpha≤0.05，非全屏）；光丝=该轮实际 edges 条数（1 device px）；标签 DOM 每帧投影更新。

**已实施修复（源码依据 + 测试断言）**：
- r7 幕布限频（真实时间 ≤60fps，rAF/时间线采样保留原始频率）+ conic 单 stroke + curtainStats 真实计时。真实复测（上两组）确认 p95 从 41.6/33.5 → 16.7/12.5 → 12.5/8.4。
- r9 lens DPR 单位统一（uRes 物理像素 vs CSS 坐标）。
- r10 lens y 轴翻转修复：LENS_FRAG 的 p=vUv*uRes 是 PlaneGeometry 底部原点 uv（v=0 在屏幕底部），而 lensUpdate 收 CSS 顶部原点 cy——此前 y 未翻转导致扭曲中心上下镜像（RT 中心样本不敏感，上下偏心样本可独立核验）。已按 RT 实际高度翻转 `uCenter.y = rt.height − cy×dpr`（starmap.js lensUpdate；测试 8 条偏心样本断言全过）。dpr≠1 真实视觉核验（偏心样本）留外部。
- r11 进入中 browser Back 幕布泄漏修复（真实回归）：普通新页角色00 Enter 后立即 Back，迟于 1.45s 仍有 1 个 display:block 的 .imm-curtain（body lock/overlay/inert=0 且焦点还原均正常）——`exit(true)` 在进入中 tlAbort 后直接 beginExitFull，后者 `cinemaCurtain = makeCurtain()` 覆盖旧引用，进入幕布永久残留。修复=替换前 `removeCurtain()` 释放旧幕布（beginExitFull 与 enterCinema3D 两处对称）；负向验证：移除修复后回归测试 3 条 FAIL（幕布唯一/零残留/幂等），恢复后全过。
- r11 QA reduced 转场中可操作（真实实测：`.tv-qa-panel` 被 `setInert(true)` 置 inert、按钮点不到）：① `setInert` 豁免 `.tv-qa-panel`（与既有 `.tv-imm-debug` 同构，仅显式 QA URL 下面板存在，正式页面零旁路、生产焦点管理不变）；② motion 只读导出 `inTransition()`（时间线运行态查询）；③ QA reduced 按钮转场中点击=安排延迟切换（转场结束后再派发生产 change，100ms 轮询/30s 上限），不与真实时间线竞态。
- r11 `stopQaPanel` 复位 `qaPanelCreated`（面板移除后允许再建，测试/诊断反复开关的幂等语义）。
- r12 透镜 S=0 等价守卫（可证实的每帧冗余消除，**非尖峰归因、不据此宣称性能通过**）：`_tick`/`renderOnce` 在 `_lens` 存在时无条件双 pass（离屏 RT + 全屏 quad）；LENS_FRAG 的 `S = uStrength×(1−smoothstep(.35,.8,R/rmax))×smoothstep(0,.08,R/rmax)` 在 R=0、R/rmax≥.8、strength=0 三种情况为 0，frag 输出 `texture2D(uTex,vUv)` 与原图同纹理同 uv（颜色/alpha 等价）——该帧双 pass 为纯冗余。新增 `_lensEffective()` 守卫（starmap.js）：仅 S=0 帧跳过无效 RT+quad 走单 pass；透镜生命周期（lensBegin/lensEnd、RT 创建/释放）与活跃透镜渲染不变。测试 10 条三态断言（0/边界 0.8 与 0.79/strength=0/活跃双 pass/_tick 与 renderOnce 两处/生命周期）全过。
- r12 QA reduced 即时派发（取消 r11 的延迟轮询）：转场进行中点击也立即派发生产 change（initReduced→applyReduced，转场中走 jumpToEnd 语义，与真实 OS 转场中切换完全一致），可验收「转场进行中开启」；操作建议焦点置按钮后用 Enter 键触发（避免点按快进干扰）。已验证：转场前 reduced 模拟能走 cin-reduced、退出清零；**系统真实 reduced 信号未测**。

## 6. 剩余项（如实）

 1. **验收第 9 项未达标（如实多组并列）**：两组 QA 前台稳定采样 p95 达标；r17 新开 QA 组与 r21-final 组 0/20 轮达双门槛（enter/exit 最大 p95 最差 41.6/33.3ms、>32ms 计数最大 12/8）；普通新页两组 enter p95=33.3/29.2 超 20 口径。静态检查无可证实冗余（透镜 S=0 守卫已消除唯一可证实的每帧冗余）；后续定位限真实设备分阶段 profile（见第 6 条）；勿调阈值/冷启动采样/rAF 定义/动效。
2. 验收第 3/4/5/8 项的逐帧人眼复核（证据已归档待外部确认）：进入向 0..1400 十帧与 dark 600/800/980（`stage6-current-*`）、默认视口两底色 980 四角同色（`stage6-default-*`，JPEG #030409）、退出中真实 resize 1920×1080→1280×800 与清理——已归档，逐帧判定留外部；切标签页/运行时 reduced 真实逐项仍待归档。
3. lens y 翻转修复后 dpr≠1 真实视觉核验（上下偏心样本；RT 中心不敏感）。
 4. QA reduced 运行时切换浏览器侧已实测（`stage6-reduced-during-transitions-injected-2026-11-19.json`：进入/退出进行中 QA 即时事件均跳到正确终态、退后清零+焦点恢复）。**仍待实测**：系统真实 reduced 信号（OS 偏好真实切换）、切标签页。「模拟启动无 WebGL」已实测通过（第 11 项）。
 5. travel 转场 20 轮级真实采样（normal 页已含 travel p95=24.8/25ms、>32ms=0；20 轮级采样保留在诊断区与 travel 测试）。
 6. **次轮建议：限真实设备性能定位**。透镜 S=0 守卫消除的是可证实冗余帧工作（R=0/边界/strength=0 帧不再做无效 RT+quad）；多组真实 20 轮仍未达标（第 9 项），后续定位限真实设备分阶段 profile（r9 采样基建 + 指引 `stage6-2026-11-18/stage6-profile-sampling-guide-2026-11-19.md`），不归因、不调阈值。

## 7. 证据索引（外部真实，目录 `…01a1df7d-b03d-76f1-9bc5-6075fcfb7bba/`）

- `stage6-visible-stable-result-2026-11-19.json` — 第一组 20 轮（稳定前台、幕布优化后）：max enter p95=16.7 / exit p95=12.5，第 1 轮 enter 5 帧 >32ms，资源全程 {5,7}。
- `stage6-1080p-visible-ready-formal-2026-11-19.json` — 第二组 20 轮（真实 90 帧完成后刷新首进）：max enter p95=12.5 / exit p95=8.4，仅第 19 轮 exit 3 帧 >32ms，其余 19 轮完整通过，资源全程 {5,7}。
- `stage6-1080p-r21-final-20cycles-2026-11-19.{json,txt}` — 第五组（最终落档：1080p CSS/DPR1.1 Intel UHD、mid/full、GPU finish OFF、首 90 帧已完成）：基线与第 20 轮均 {5,7}；0/20 轮达双门槛（enter/exit 最大 p95=41.6/33.3ms、>32ms 计数最大 12/8）；验收 9 仍未达标，不归因。
- `stage6-1080p-r21-normal-2026-11-19.json` — 普通页（角色00→25→返回焦点00）：遮罩/inert/锁清零；enter/exit/travel p95=29.2/24.8/24.8ms、>32ms=6/1/0。
- `stage6-reduced-during-transitions-injected-2026-11-19.json` — QA 即时 reduced 事件实测：进入/退出进行中分别跳到正确终态，退后清零+焦点恢复（系统真实信号、切标签仍未实测）。
- `stage6-contextloss-during-enter-2026-11-19.json` — 进入约 610ms 真实上下文丢失 → SVG：旧 GL/幕布/inert/锁清理通过。
- `stage6-1080p-r17-20cycles-2026-11-19.{json,txt}` — 第四组（r17 新开 QA、GPU finish OFF、1920×1080 DPR1.1 mid/full）：90 帧校准 p95=37.5ms；20 轮资源稳定 {5,7}；0/20 轮满足两阈值，enter/exit 最大 p95=37.6/29.1ms、最长帧计数最大 12/6（与旧前台 19/20 组并列保留，不归因）。
- `stage6-popstate-curtain-fixed-2026-11-19.json` — 进入中 Back 幕布泄漏修复的真实复验（180ms 换场前/1040ms 换场后两时机：幕布/overlay/inert=0、焦点回角色00）。
- `stage6-1080p-visible-normal-quiet-2026-11-19.json` — 第三组（普通新页、不在转场时读取 UI：角色00→25→原焦点00）：enter/exit/travel p95=33.3/20.7/25ms、>32ms=9/1/0（enter p95 超口径，如实并列）。
- `stage6-initial-nowebgl-injected-2026-11-19.json` — 启动无 WebGL 注入实测通过（初始 SVG1/3D0、角色00 详情可进、返回 focus SVG g、curtain/overlay/inert/lock 清零）。
- `stage6-current-*` — 进入向 0..1400 十帧 + dark 600/800/980 逐帧归档（800ms r=1282、环度 0.24、画面边界离开画面——偏差见 §3 第 8 条）。
- `stage6-default-*` — 默认视口两底色 980 四角同色（JPEG #030409；canvas 覆盖实际视口）+ 退出中真实 resize 1920×1080→1280×800 与清理。
- `stage6-1080p-20cycles-preview-closed-2026-11-19.txt` — 优化前对照（max p95 41.6/33.5、19/20 轮 p95>32；旧证据保留）。
- `stage6-contextloss-focus-fixed-2026-11-19.txt` — 真实 context loss 回退全过 + 回退后 Enter/焦点还原。
- `stage6-1080p-20cycles-geometry-fixed-2026-11-19.txt` / `stage6-1080p-20cycles-texture-initialized-2026-11-19.txt` — 早期 20 轮对照（geometry/texture 基线修复证据链）。
- `stage6-qa-initial-2026-11-19.txt` / `stage6-contextloss-initial-2026-11-19.txt` — 阶段⑥初期 QA 与回退缺陷原始记录。
- `stage5-r2-white-*.jpg` — 白底吞没退出关键帧实拍序列。
- `stage6-brief-2026-11-18.md` — 阶段⑥验收 brief（8 项约束+交付要求）。
- `stage6-recovery-brief-2026-11-19.md` — 阶段⑥恢复交接（性能收尾口径）。
