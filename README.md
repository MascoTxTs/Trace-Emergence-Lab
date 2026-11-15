# Trace & Emergence Lab

最新可用能力：**本机只读查看页已跑通，界面自 2026-11-13 起统一为简体中文**。UI 逐轮由真实浏览器核对：第三轮互动、第四轮技术/版面、第五轮简中界面技术验收均已通过，验收由外部验收工具实际操作（浏览器操作非 DeepWorks 执行；我尚未亲自完成审美验收）。2026-11-13 第六轮新增 120 人星图弹性拖动（指针拖动、邻接牵引、松手回弹、静止/动态切换）→ 单击聚焦 → 圆形遮罩扩张 → 页内沉浸式角色详情 → 退出反向还原；折叠的「布局与转场」参数区与「性能采样」控件。2026-11-14 外部第三轮复验（真实内嵌预览 275x679、seed2 beta0 t10、120 节点、原生鼠标 (1068,359)→(1020,400)）：快速拖动已产生实际位移/连线伸缩与回弹、未误进详情；10 秒采样 rAF p50/p95/max 4.2/8.6/29.2ms、>32ms=0、1995 帧，布局单帧（含 physics+DOM）0.6/0.8/1.7ms、792 步，随后动画状态「静止」；单击进入 role41、Esc 退出正常；另通过静止双击仅 1 overlay、明暗主题背景继承、搜索/群组/全选/排序、beta1/t5 时点与退出后 transform 一致、390x844 窄屏角色详情无横溢、role-999 错误可回、故意错误控制台 HTTP 标注预期。同日外部最终核对：275 视口新 header 已实测无重叠（退出按钮 right≈114.9、星点/槽位 left≈124.9–right≈150.9、标题 left≈160.9）、标题「角色01 · 种子2」已去重、沉浸 dialog260=scroll260；390 下展开参数+实际性能结果 doc375=scroll375、perf295=scroll295（性能 JSON 换行修复有效）；275 下探索页 select.ctl（数值条件筛选）横溢已用纯 CSS 修复（max-width:100%+min-width:0 缩进父容器，未用 body overflow 隐藏、选项内容不变）。性能采样发生在 header 小修之前；结论仍仅代表该次本机内嵌预览，不宣称每种设备/每次版本都测过；真实 OS 偏好切换与真实手机触摸仍未实测。自动化 120 节点 JS 单元用 bigNetwork 最近 4 邻居合成 fixture，不是冻结 trace 的真实消息网；真实 120 节点/真实当轮边的拖动性能依据外部内嵌预览采样。技术核对与本人审美验收仍分开：外部技术核对已通过，本人审美验收待进行。2026-11-15 我决定新审美（本人观感验收：旧版本不通过；此前技术核对通过不能当审美通过）：重做「角色星图→角色详情」的电影感转场与场景 UI。星图与沉浸详情场景固定为近黑深蓝紫 #05060f→#0b0d1f 极克制渐变（不再随页面明暗），冷白/蓝白星点+径向渐变多层 glow（蓝白点=投 B、冷白点=投 A、大小=信息量 m，事实标识保留在文字/浮窗/细标记）；仅转场中出现吸积盘（#ffb25b 琥珀→#ff5f8f 玫红→#6a5cff 靛紫细亮渐隐光环，慢转、中段最亮、全覆盖淡出），无廉价闪烁/全屏彩虹/强闪光/剧烈旋转/大量粒子。进入≈1800ms 三段重叠：①0–900 镜头推进（世界层以被点星为原点 scale1→2.2、按距离分层视差/blur/淡出、连线标签淡出、选星 0.92→1 按压后放大变亮移向中心、从被点星实际屏幕位置连续开始）；②600–1400 黑洞扩张（纯黑圆按窗口对角线半径覆盖可视区、边缘星场向心微拉伸/微旋是视觉近似非物理模拟、全黑约 100ms 呼吸点）；③1300–1800 详情浮现（黑场退去、共享星落左上独立槽位低频呼吸光、详情层级 60ms 错开、文字不进镜头模糊滤镜、毛玻璃返回按钮、完成焦点到详情标题）。退出≈1400ms 真正反向同一路径并精确还原源视图（seed/beta/t/筛选/zoom/拖动布局/滚动不动）。减少动态（含运行时变化）降级 300ms 淡入淡出；质量档按设备能力分 blur/粒子，低档保留三阶段语义。参数面板新增「电影转场」（进入/退出时长、吸积盘强度、星尘密度、质量档、重播转场；旧 localStorage 360ms 偏好不再读取、不覆盖新默认）；性能采样新增「进入+退出」真实阶段 rAF 记录（p50/p95/max、>16.7ms/>32ms、样本数、设备/视口/人数/质量档/阶段/时长）。其余导航/表格/来源仍跟随系统明暗；深色详情减轻框线/卡片堆叠/大块警告的报告感。本轮由 DeepWorks 实际实施（代码/测试/文档），外部随后做真实页面核对（真实手机未测待验证）；本人审美验收仍待进行；暂未提交 Git。可查全部 20 个 q1 种子（侧栏单选索引），首页并排所选 seed 的角色消息网与末轮 B 票对照；从 120 位角色下钻至逐轮信息、九张卡首次到达路径及另一条件原始消息。这是合成只读实验（0 LLM 角色；q=1 收到新卡一律采纳是合成假设），不是现实真相；没有修改研究参数或新增正式模拟。

[打开本机页面](http://127.0.0.1:8767/)（本轮现行入口；后端静态白名单已含 motion.js） · [使用／重启与验证](docs/local-viewer.md)。在项目根目录执行 `python -m src.trace_viewer --port 8767`（或 8766；旧 8766 进程仍在运行但白名单未更新，motion.js 会 404，需重启后才生效）；仅 Python 标准库、127.0.0.1、无编辑／执行端点。旧 8765 后端不具新查看 API，不列为现行入口。第三、四轮 UI 修复与第五轮简体中文化、第六轮星图动态与沉浸转场由 DeepWorks 工具在本 E06 会话实际完成；本轮真实测试（exit 全 0）：Python 130 项、JS 启动 26 项、交互 97 项、星图动态/转场 104 项；8767 上 HTTP 静态/API 全部 200（[round-4-fix](experiments/ui-redesign-platform-2026-11-12/round-4-fix/round-4-fix.json)、[ui-simplified-check](experiments/ui-simplified-platform-2026-11-13/checks/ui-simplified-check.json)、[starmap-motion 记录](experiments/starmap-motion-platform-2026-11-13/round-record.json)）。第四轮真实浏览器验收证据（[核对档](experiments/ui-redesign-platform-2026-11-12/browser-final/ui-redesign-final-browser-qa.json) 与桌面/深色/手机三张实拍）与第五轮简中界面外部工具技术验收（[核对档](experiments/ui-simplified-platform-2026-11-13/browser-final/ui-zh-cn-browser-qa.json) 与三张截图：桌面/手机/DeepWorks 会话内嵌预览）均由外部验收工具提供并原样归档，通过结论来自该外部报告；本人审美验收仍待进行。第六轮外部全部证据（第一轮反馈、第二轮失败与修复、第三轮复验 AX/截图/性能样本、最终 275/390 截图）已原样归档到 [starmap-motion 实验目录](experiments/starmap-motion-platform-2026-11-13/)（browser-round2/、browser-round3/、browser-final/ 分目录，files.json 含来源路径、SHA256 与验证阶段；性能采样发生在 header 小修之前）；733 个起点受保护文件保护核对已重跑（716 逐字节一致、17 变更全为产品源码/测试/文档、研究数据与旧证据零变更、0 缺失，[protection-check-final.json](experiments/starmap-motion-platform-2026-11-13/protection-check-final.json)），产品来源 hash 快照见 [product-source-hashes-final.json](experiments/starmap-motion-platform-2026-11-13/product-source-hashes-final.json)。第六轮已按既有授权提交并推送 origin main（真实 hash 留 Git 与会话）。真实拖动手感与窄屏已由外部验收者实际核对通过；真实手机触摸未实测；本人审美验收仍待进行（Node 物理为逻辑基准，不冒充浏览器实测）。第七轮（2026-11-15）电影感转场与深空场景由 DeepWorks 实际实施：真实测试（exit 全 0）Python 130 项、JS 启动 26 项、交互 97 项、星图动态/电影转场 148 项；tracked 文件哈希起点与本条指令已存档 [cinematic-starmap-platform-2026-11-15/](experiments/cinematic-starmap-platform-2026-11-15/)；真实失败与修正已记 development-log；暂未提交 Git，等外部真实页面核对修正后再由我按既有授权提交推送。同日外部首版真实页面核对不通过（原样证据归档该目录 browser-first/）：高档进入 p50/p95/max 20.8/58.3/133.2ms 不称 60fps，且正常完成被误标中断、详情重复堆叠、星点位置不当；DeepWorks 已按外部只读定位做六项最小修复（完成/中断与首帧分开记录的真实未截断 rAF 采样、黑洞/吸积盘/飞行星 transform-only 去每帧 layout 读写、景深改屏幕几何距离、参数 KEY 名对齐刷新生效、沉浸详情去重+单行克制对照+说明细线展开、语义标题可聚焦+自动档实测逐级降档），真实测试全 0。外部第二轮性能仍不通过（证据原样归档该目录 browser-round2/：cinematic-second/low/native-perf.txt；进入 p95=29.3/max133.4、390x534 低档 20.8/33.4/37.5、内嵌 275x679 进入 12.6/41.6/91.6 退出 8.4/33.3/70.8，自动退档≠通过，首帧间隔出现负数）；DeepWorks 已做针对性渲染降本（[记录](experiments/cinematic-starmap-platform-2026-11-15/render-cost-canvas-round-2026-11-15.json)）：仅转场期间近/中/远星点+静态微光预绘成 3 个有界 Canvas 图层（分块预绘制、模糊/光晕一次性烘焙、每帧只合成 transform/opacity）、选星单独共享元素、吸积盘预绘 640px 有限纹理只旋转/缩放、首帧负值按同帧派发记 0（不 clamp 后续帧/不略采样/不平滑统计）、自动档保守起步实测升降、首页图例改「冷白A/蓝白B」；真实测试 exit 全 0（js-motion 148 / js-channel 97 / js-bootstrap 26，本轮未改 Python 未重跑 130 项），等外部固定视口复测。平台测试（Python/JS/HTTP 由 DeepWorks 工具执行）与外部浏览器验收分界保留，不把外部核对冒称 DeepWorks 跑过。初版建构与后续独立修正的历史另存，不把初版冒烟测试等同最终页面验收。

最新只讀進展：其餘18個既有q1種子已完成同樣逐人分解，合併20對核對通過。其餘18對B票11減／4增／3不變，群體均A→A；原seed2/19是僅有2次B→A。全20對均收件更不均，但仍有4對B票增加。兩例能展示常見方向與門檻路徑，翻轉結果屬被挑出的個案。[整批診斷與代表性](docs/all-seed-q1-diagnosis.md) · [20對CSV](reports/all-seed-q1-diagnosis-2026-11-12/seed-comparison.csv)。沒有新模擬或參數變更。

最新只讀診斷：已追查seed2、19在q1下的逐人B票差。seed2流失21、補入13，64→56票；seed19流失23、補入18，63→58票。兩例新增不同P接觸較少、重複投遞較多；部分流失者收件相同或更多。已追到首次送達與上游選卡差異，沒有重跑模型或改參數。[診斷報告](docs/seed-2-19-vote-diagnosis.md) · [逐人CSV](reports/seed-2-19-q1-diagnosis-2026-11-12/role-comparison.csv)。

最新成果：**q敏感性120人批次已執行並完成只讀復驗／獨立核對**。q0.5與1共80個新條件，引用原q0.8的40次，仍為20個配對種子區塊。q1時均等組2/20選B，回饋組0/20；q0.5／0.8兩組皆全選A。原模型與v1不改。

初版校驗誤把q1選A判失敗，退出1的原件已保留；修正後DeepWorks只讀復驗退出0、190項檢查通過，沒有新增模型運行。原79項測試通過，獨立核對全部120份trace及統計；精確配對差另修正兩個浮點近零的符號計數。[結果、來源限制與重跑](docs/information-feedback-q-sensitivity-results.md) · [獨立複核](reports/information-feedback-q-sensitivity-review-2026-11-12/audit.json)。下方待審／待運行文字為本輪較早歷史。

本輪更新：我已明確確認 q 敏感性具體方案，並在執行前 [凍結正式協議](docs/information-feedback-q-sensitivity-protocol.md)；接著讓 DeepWorks 執行80次新運行。以下待審草案文字屬批准前歷史。新運行結果尚待實際產物與獨立核對，不預先寫成成功。

最新規劃：我同意接續 q 敏感性方向，已整理 [具體方案草案](docs/information-feedback-q-sensitivity-draft.md)：建議 q=0.5／0.8／1.0、沿用 20 個配對種子與 β0/1，新增 80 次、引用原 40 次。具體數值與比較規則仍待確認；本輪沒有新運行。原 v1 結果不變，靜態檢查與原 40 份 trace 雜湊核對已通過。

最新成果：**120 人正式配置 v1 已先凍結、後由 DeepWorks 完成 20 配對種子 × 2 條件共 40 次運行**。每次 120 人、0 個 LLM；10 輪、q=0.8、β=0 vs 1。79 項測試、60 項批次斷言及全部軌跡的獨立核對通過。

主要 k-Gini 均值為 0.087929／0.094569，配對差均值 +0.006639，95% 配對 bootstrap 區間 [0.004967, 0.008217]；19 正、1 負。兩組 20/20 都選 A，最優 B 命中率皆 0；沒有改善群體選擇，不改參數追效果。這是固定合成規則的結果，不是現實有效性驗證。

[凍結協議](docs/information-feedback-120-protocol.md) · [正式結果與逐人例子](docs/information-feedback-120-results.md) · [原始分析](experiments/information-feedback-120-v1-2026-11-12/analysis.json) · [獨立核對](reports/information-feedback-120-v1-review-2026-11-12/audit.json)。原始文字摘要的四個均值誤植已更正並留存，原軌跡與分析檔未變。E06 閘門仍專用，完整產品閉環尚未完成。

以下是按時間保留的較早進度，待審文字不能取代本次已凍結配置。

最新可用能力：**資訊取得正回饋最小規則核心 0.1.1** 已跑通；79 項測試通過，DeepWorks 已執行 12 人、0 個 LLM、單一配對種子的技術探針與回放。兩條件最後皆選 A，不作機制結論，未冒充正式 120 人實驗。[實作與驗收](docs/information-feedback-probe.md) · [完整軌跡與結果](experiments/information-feedback-final-2026-11-12/summary.json)。

```powershell
python -m unittest discover -s tests -t . -v
python src/information_feedback.py 0
python src/information_feedback.py 1
```

CLI 目前固定輸出 12 人技術 trace，並未接上新場景准入器。下方較早進度保留作歷史。


研究決策更新：**場地選擇場景與共同 A／分散 B 結構已確認**；[資訊取得正回饋機率草案](docs/information-acquisition-feedback-draft.md) 已整理，含均等對照、採納分離、記錄與比較方法。公式及數值仍待確認，未實作模擬。


研究設計待確認：[單一場景證據→參數草案](docs/scenario-evidence-parameter-draft.md)，含新合成場地選擇材料、逐項映射、手算與兩組待決定事項。這是草案，沒有新增模擬或正式場景准入能力。


最新可用能力：**最小只讀消費者 0.1.1** 已接上配置閘門，53 項測試及平台正常／拒絕鏈路驗收通過。[使用說明](docs/config-consumer.md) · [實測證據](experiments/consumer-final-2026-11-12/manifest.json)。

在專案根目錄執行，結果目錄須尚未存在：

```powershell
python src/config_gate.py experiments/e06/candidate.json --output-dir experiments/gate-readonly-demo --timeout 30
python src/config_consumer.py experiments/gate-readonly-demo
```

正常消費只輸出兩項准入值；拒絕配置、缺最終准入檔或內容不一致均無配置輸出。消費者不修改運行目錄，也不執行模擬。下方較早進度保留作歷史。


目前可用能力：**配置閘門 0.1.1**。DeepWorks 實作初版，Codex 審查修正，最後由 DeepWorks 復驗。20 個測試通過；仍以 E06 專用校驗器為唯一後端。[使用契約](docs/config-gate.md) · [最終平台驗收](experiments/config-gate-final-2026-11-12/manifest.json)。

在專案根目錄，用可用的 Python 3 執行（結果目錄必須尚未存在）：

```powershell
python src/config_gate.py experiments/e06/candidate.json --output-dir experiments/gate-run-001 --timeout 30
python -m unittest discover -s tests -t . -v
```

退出碼 0＝已准入，1＝校驗拒絕，2＝執行／輸出錯誤。只有本輪退出 0 且存在最終准入檔才可交給下游。尚未接模擬消費者；下方較早進度保留作歷史。

目前專案位置：`C:/Users/lenovo/Desktop/s/Trace-Emergence-Lab`。DeepWorks E06 工具調度與拒絕分支已實測通過，見 [平台驗收](docs/e06-platform-probe.md)。原有失效工作區及歷史路徑僅供追溯。


**Evidence-Grounded Social Dynamics Simulator**

基于证据的社会事件重建与群体动态模拟平台。

我正在验证从事件证据到模拟输入的流程。目前可以在 DeepWorks 项目工作区调用本地证据审查 Skill，并用合成样例核对输出。模拟引擎和完整工作流仍在规划中。

2026-11-12：Codex 已重跑 E06 本機校驗，原樣通過、三個故障副本被拒絕。DeepWorks E06 工具調度與拒絕分支已實測；Hidden Profile 與 120 人設計仍是候選。現行平台口徑以 [核心說明第 6 節](docs/project-brief.md) 為準。

先讀 [現況與下一步驗證方案](docs/progress-and-validation-plan.md)，可直接核對原始結果與可複製的 DeepWorks 提示。

## 重跑目前可用的驗收

在專案根目錄，使用可用的 Python 3，無需第三方套件：

```powershell
python experiments/e06/validate_candidate.py experiments/e06/candidate.json
python experiments/e06/recheck_local.py
```

第一條只輸出兩項准入值；第二條重跑原樣及三個故障案例，產物在 [本機回歸報告](reports/e06-local-recheck-2026-11-12/results.json)，預期 all_passed=true。若 PATH 沒有可用 Python，見驗證方案中的本機實際命令。這是 E06 專用驗收，不是完整產品啟動指令。

## 阅读顺序

1. [核心项目说明](docs/project-brief.md)：方向、已确定约束与长期决策依据。
2. [研究笔记](docs/research-notes.md)：研究问题、实验方案、风险和排期建议。
3. [竞品分析](docs/competitor-analysis.md)：公开证据、技术比较与尚未确认的空白。
4. [架构比较](docs/architecture.md)：四种 100+ 人口方案及平台验证门槛。
5. [开发日志](docs/development-log.md)：真实工作、决策状态与变更记录。
6. [资料索引](docs/source-register.md)：原始材料与外部来源。

## 目录

```text
Trace-Emergence-Lab/
├── README.md
├── docs/
├── data/
├── src/
├── tests/
├── experiments/
└── reports/
```

data 放经授权或合成的材料；src 为未来实现预留；tests 为必要验证预留；experiments 保存配置、种子与运行记录；reports 已保存本機 E06 回歸原始紀錄，课程交付仍待制作。空目录暂用 .gitkeep 保留。

我先用本地 Git 记录开发过程，GitHub 仓库保持私有。公开时间按比赛规则决定，公开前再复核素材授权与仓库历史。

我会把重要决定和试验结果写进 docs。开发过程见开发日志，实验场景和实现范围会在预研后确认。
