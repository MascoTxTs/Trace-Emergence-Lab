# vendor/ 本地化依赖说明（位于 src/viewer_static/vendor/，随静态目录由查看器直接提供）

## three.min.js

- 包：Three.js **r128**（2021-04-14 发布），官方构建的单文件核心（UMD，`build/three.min.js`）。
- 来源（下载用，运行时不用 CDN）：https://cdn.jsdelivr.net/npm/three@0.128.0/build/three.min.js
- 大小：603,445 字节；SHA256 `9274BBCEC8D96168626C732B5D31C775AA8CFB7EAA0599BEC0C175908A2C1CE2`（本地实测一致）
- 许可证：MIT（文件头保留 `// @license Copyright 2010-2021 Three.js Authors`）。
- 使用方式：`src/viewer_static/index.html` 在 starmap.js 之前以 `<script src="/vendor/three.min.js"></script>` 加载，
  暴露全局 `window.THREE`。运行时**不**使用 CDN、**不**加载 examples/jsm 附加包
  （不使用 OrbitControls / EffectComposer / UnrealBloom / Line2，全部自写）。
- 版本策略：**固定版本**，不随新版本升级（升级需另开会话评估并同步更新本说明与哈希）。
- 该版本为单文件核心，无需拷贝额外拆分文件。

## 回退

- 若 `window.THREE` 缺失或 WebGL 上下文创建失败，`TV.StarMap.create` 自动回退到
  `src/viewer_static/starmap-legacy.js`（旧 SVG 实现，内容不再修改），并通过包装层禁用
  旧物理拖动与旧转场（转场降级为 300ms 淡入淡出）。
