# 阶段① 精简交接（handoff-stage1）

**范围**：银河总览 + 导航 + 本地固定版本 Three.js + 旧 SVG 不可变备份/自动回退 + 必要兼容接线。未 commit/push/发布。

## 实际修改
- 新增 `src/viewer_static/vendor/three.min.js`（r128 固定版，SHA256 9274BBCE…，MIT）+ `README.md`（版本/来源/哈希）。
- 新增 `src/viewer_static/starmap-legacy.js` = 原 starmap.js 字节不变。
- 重写 `src/viewer_static/starmap.js`（3D 银河总览 + 轨道导航 + 兼容代理 + 回退包装层）。
- 修改：`index.html`（脚本顺序）、`trace_viewer.py`（白名单 +2）、`style.css`（新色板背景/3D 样式）、`app.js`（图例文案）、`motion.js`（setLegacyFallback、tier 支持 mid、exit 回退 300ms 分支）。
- 测试：三个 js-* 测试更新（回退路径语义）；Python 未改。

## 检查
- 全量测试通过：Python 130；js-bootstrap / js-channel / js-motion 全绿；node --check 通过；mock-THREE 冒烟（`.deepworks/tmp/mock-three-check.mjs`）3D 构造/渲染/筛选/生命周期全链路 OK。
- vendor 路径统一：唯一位置 `src/viewer_static/vendor/three.min.js`（与 STATIC_DIR/白名单一致）；curl 实测 `/vendor/three.min.js` 200、603445 字节、SHA256 与本地一致，返回为 r128 UMD JS。
- 8767 查看器隐藏后台运行：首页 / starmap.js / starmap-legacy.js / vendor/three.min.js / api 全部 200。
- 规格 task-spec.txt 与上传文件字节一致。
- 外部核对缺陷已修复：①0 匹配人数取 nodes.length；②淡化口径任一端即不画边；③真实时间节流（60/30fps）+ 首 90 帧校准样本分离；④vendor 路径统一 + 字节哈希核对；⑤工厂诊断不吞错误（console.warn/error + `.map-fallback-note` 可见原因 + `dataset.renderMode`），面板显示「渲染模式：3D 银河（WebGL）」供一眼确认 canvas 银河而非 SVG 回退。

## 失败/受限
- 无测试失败。真实设备视觉与性能（旋臂观感/手感/60-30fps/1080p 中档 p95、真实 WebGL 渲染与 shader 编译）**待外部真实浏览器验证**。
- 运行时 WebGL 上下文丢失的动态回退、首 90 帧实测定档、完整 dispose 审计 = 阶段⑥待办（当前仅暂停渲染提示，未宣称已回退）。
- 旧彩色吸积盘转场在 3D 主路径仍运行 = 阶段③替换前的既定过渡状态。

## 下一步
阶段②：详情场景静态版（直接切换、无转场）。等待用户下一条指令推进。
