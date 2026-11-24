# 3D 银河三项修订 — 归档总结

> 项目：`Trace-Emergence-Lab`（固定银河排版查看器：星点 = 角色、连线 = 该轮实际消息，非力导向）
> 分支：`main` · 日期：2026-11-24
> 配套规格与历史：`experiments/galaxy3d-platform-2026-11-15/`（task-spec.txt / dependency-map.md / progress.md / handoff-stage1~6.md）

## 一、概述

本次「3D 银河三项修订」在既有六阶段（①总览+导航 → ②详情静态版 → ③进入转场与黑洞幕布 → ④角色间跳转 → ⑤真正反向退出 → ⑥降级性能与交付收尾）基础上，完成三项收尾修订：总览连线升级为 Ribbon 带状流光、详情深空版面重构为 2D 关系方块、单星弹性拖拽与平行短标签，并把进入/跳转/退出动画闭环、`imm:true` 研究数据排版一起归档。

## 二、核心改动

### 1. 总览 Ribbon 连线与悬停流光
- 该轮实际 edges 由细 `gl.LINES` 升级为**屏幕空间等宽带状 Ribbon**（`buildEdgeRibbon` / `buildBoxRibbon`，24 段二次贝塞尔微弯，`aWidth/aAlpha/aFlow` 属性）。
- 悬停某星时其连线 alpha→0.85（160ms 渐亮），被筛选淡化的节点连线 alpha 归 0，流光沿 sender→receiver 方向流动（仅高/中档）。

### 2. 详情深空版面与 2D 关系方块重构
- 详情场景收敛到**平面 2D 关系方块**（`boxCamDist=6.0`，正交感构图），被点星居中方块中心，邻居围绕排布。
- 邻居布局改用**确定性哈希**（FNV-1a，键「当前角色:邻居角色」），严格禁用 `Math.random()`，保证每次进入布局稳定可复现。
- 半径按**相机可见半宽比例**标定（见 §三 根因 1），连线从中心一小团铺开到整个方块。

### 3. 单星弹性拖拽与平行短标签
- 邻居星支持**单星弹性拖拽**：`neighborDrag` 模式，松手后以临界阻尼弹簧（`springCritDamped`，`dragReturnMs=400`）回位，无弹跳、无过冲；拖拽半径限制在安全半径内（`detailDragMove`）。
- 连线标签**沿连线方向旋转平行贴线**，位置 = 连线中点 + 法向偏移 10px，短标签不遮挡连线与星点。

### 4. 进入 / 跳转 / 退出动画闭环
- 进入（enterMs 1400，黑洞幕布光子环 + 引力透镜）→ 跳转（travelMs 520，贝塞尔弧线 + 临界阻尼弹簧）→ 退出（exitMs 1100，真正反向：径向收拢 → 全黑换场 → 黑洞反向收缩 → 镜头拉回）全链路闭环。
- Esc 任意阶段安全取消、空格/点击快进、`prefers-reduced-motion` 全禁动态降级为 300ms 淡入淡出。

### 5. `imm:true` 研究数据排版
- 详情研究数据面板以 `imm:true` 排版参数渲染（`motion.js` 中 `{ seed, role, t, imm: true, metricsEl }`），面板高度按数据落地 240ms 平滑过渡，不出现布局跳动；数值全部可追溯到 `network`（edge count 聚合优先，缺失如实标 TODO，禁造数）。

## 三、真机修复的关键根因

1. **关系方块连线过短 / 分叉重合（本轮核心）**：邻居布局半径原为固定世界绝对单位 `[0.52, 0.80]`，与相机可见半宽无关，方块尺寸随窗口变化时连线像素长度不随之缩放，导致分叉线过短、重合或飞出。修复：新增 `_detailVisibleHalf()`（`= boxCamDist·tan(fov/2)`，fov=42°、boxCamDist=6 → **2.303184** 世界单位），半径改为可见半宽比例 `[0.50, 0.80]`，安全半径 `0.82`（四周留约 18% 边距给星点/微动/节点名）。调整后连线像素长度：S=420px 从 [47,73]px 拉长到 [92,172]px，S=720px 从 [81,125]px 拉长到 [158,295]px（约 2.0~2.4 倍）。

2. **边界推开与限位打架**：`_pushBoxApart` 推开与 `_clampBoxBounds` 限位在边界处互相打架——两邻居都被压到外边界且切向仍过近时，会被反复压回同一点。修复：新增 `_resolveBoxTangent`，达到外边界时沿切向对称分开（保持径向 = 安全半径），不再压回同一点。

3. **扇区抖动侵入**：独立扇区角度抖动幅度过大 + 径向抖动 `0.78~1.22` 过大，导致相邻扇区侵入。修复：角度抖动 ×`boxAngleJitterFrac(0.6)`，径向抖动缩小到 `0.86~1.14`，最小间距 `48→64px`。

## 四、修改文件清单

**修改（本次修订增量）**
- `src/viewer_static/starmap.js`：Ribbon 连线、2D 关系方块（`_layoutBoxNeighbors` / `_resolveBoxTangent` / `_detailVisibleHalf`）、单星弹性拖拽、详情渲染
- `src/viewer_static/motion.js`：进入/跳转/退出动画闭环、平行短标签、`imm:true` 排版分派
- `src/viewer_static/app.js`：图例与详情文案、渲染模式诊断
- `src/viewer_static/style.css`：详情深空版面、2D 方块、平行标签样式
- `src/viewer_static/role.js`：研究数据面板排版配合
- `src/viewer_static/index.html`：脚本顺序接线
- `src/trace_viewer.py`：静态白名单
- `tests/js-bootstrap-test.mjs`、`tests/js-channel-test.mjs`、`tests/js-motion-test.mjs`、`tests/jsdom-stub.mjs`：测试适配

**新增（运行时依赖 + 测试 + 文档）**
- `src/viewer_static/starmap-legacy.js`：旧 SVG 实现字节不变改名，无 WebGL 自动回退
- `src/viewer_static/vendor/three.min.js` + `README.md`：本地固定 Three.js r128（零 CDN）
- `tests/js-debugpanel-test.mjs`、`tests/js-detail-test.mjs`、`tests/js-exit-test.mjs`、`tests/js-stage6-test.mjs`、`tests/js-travel-test.mjs`
- `experiments/galaxy3d-platform-2026-11-15/`：task-spec.txt、dependency-map.md、progress.md、handoff-stage1~6.md、stage6 profile 指南（实验过程文档）

## 五、测试结果（提交前最终确认）

| 套件 | 结果 |
|---|---|
| Node 8 套（`tests/js-bootstrap|channel|motion|detail|debugpanel|travel|exit|stage6-test.mjs`） | ✅ 全部 EXIT=0 |
| `python -m unittest tests.test_trace_viewer tests.test_trace_viewer_network` | ✅ `Ran 43 tests ... OK` |
| `node --check`（starmap / motion / role / 各测试） | ✅ 全通过 |

## 六、待验证项（如实标注）

- Node/stub 逻辑基准通过 **不等同** 真实浏览器视觉/性能通过：Ribbon 流光与 2D 关系方块的真实渲染观感、弹性拖拽手感、平行短标签避让、1080p 中档转场 p95、连续进出 20 次 dispose 审计，均留外部真实浏览器核对。
- 文档口径：外部工具技术验收已通过，本人审美验收仍待进行，未实测项如实标注。
