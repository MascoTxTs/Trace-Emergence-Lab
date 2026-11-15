# 本機只讀檢視頁 0.1.1

我把既有 q=1、20 個配對種子的診斷接成可點選的本機頁面。這一輪只增加查閱能力，不改研究規則、不新增正式模擬。人口為120、LLM角色為0、10輪；頁面讀取既有 β0／β1 結果。完整產品的事件重建、通用場景准入及模擬執行流程仍未接通。自 2026-11-13 起，網站全部用戶可見界面統一為簡體中文；後端只讀 API 返回的傳統中文說明（provenance limits、卡片未接觸說明等）按「原文照顯並標註原始記錄／已知串顯示層映射」處理，原始 JSON、逐字引文與路徑保留原文。

2026-11-13 新增星图弹性拖动与沉浸转场；2026-11-14 外部第三轮复验通过（真实内嵌预览 275x679、seed2 beta0 t10、120 节点、原生鼠标 (1068,359)→(1020,400)）：快速拖动产生实际位移/连线伸缩与回弹、未误进详情；10 秒采样 rAF p50/p95/max 4.2/8.6/29.2ms、>32ms=0、1995 帧，布局单帧（含 physics+DOM）0.6/0.8/1.7ms、步样本 792，随后动画状态「静止」；单击原星点进入 role41、Esc 退出正常。另外部通过：静止双击仅 1 overlay、明暗主题背景 rgb(245,245,247)/rgb(22,22,24) 继承、role100 搜索匹配 1、群组流失+补入匹配 34、全选/排序、beta1/t5 进入详情 t5 与退出搜索/轮次/scroll/120 节点 transform 一致、390x844 窄屏角色详情 docWidth390=scroll390、dialog375=scroll375、内容375=scroll375、role-999 错误两处可回、故意错误控制台 HTTP 标注预期。同日外部最终核对：275 视口新 header 无重叠（退出按钮 right≈114.9、星点/槽位 left≈124.9–right≈150.9、标题 left≈160.9）、标题「角色01 · 种子2」已去重、沉浸 dialog260=scroll260；390 下展开参数+实际性能结果 doc375=scroll375、perf295=scroll295（性能 JSON 换行修复有效）；275 下探索页 select.ctl（数值条件筛选）横溢已用纯 CSS 修复（max-width:100%+min-width:0 缩进父容器，未用 body overflow 隐藏、选项内容不变）。性能采样发生在 header 小修之前；性能结论仅代表该次本机内嵌预览，不宣称每种设备/每次版本都测过。未实测项：真实 OS 偏好切换与真实手机触摸（HTTP500 沉浸失败与减少动态 pref 仅自动化模拟测试覆盖）。口径边界：自动化 120 节点 JS 单元用 bigNetwork 最近 4 邻居合成 fixture，不是冻结 trace 的真实消息网；真实 120 节点/真实当轮边的拖动性能依据外部内嵌预览采样。外部三轮证据与最终截图（AX/截图/性能样本）原样归档 [experiments/starmap-motion-platform-2026-11-13/](../experiments/starmap-motion-platform-2026-11-13/)（browser-round2/、browser-round3/、browser-final/ 分目录，files.json 含来源路径与 SHA256 及验证阶段）；733 个起点受保护文件保护核对已重跑（716 逐字节一致、17 变更全为产品源码/测试/文档、研究数据与旧证据零变更、0 缺失）。研究者本人审美验收仍待进行；本轮已提交并推送 origin main（真实 hash 留 Git 与会话）。星图可弹性拖动（拖动节点、邻接柔和牵引、松手回弹；触屏仅节点占用指针、空白可滚动页面）。2026-11-15 我决定新审美（旧版本本人观感不通过），重做电影感转场与深空场景：单击星点→约 1800ms 三段重叠（镜头推进→黑洞扩张+吸积盘→详情浮现）→页内沉浸式角色详情（复用两组对照/时点/卡片路径；初始时点=进入时所选轮；深空深色、减框线去报告感、首屏角色标志星+名称+现有说明+关键对照）→退出约 1400ms 真正反向同一路径并精确还原源视图（seed/beta/t/筛选/zoom/拖动布局/滚动）。星图下方折叠区：「布局（拖动）」（动态/静止、牵引 0–1、阻尼 0.1–0.95、重置布局）、「电影转场」（进入时长 800–2600ms 默认 1800、退出时长 600–2200ms 默认 1400、吸积盘强度、星尘密度、质量档 自动/高/低、重播转场、恢复默认；旧 tv.motionMs=360 不再读取）与「性能采样」（手动 10 秒 + 进入/退出转场真实阶段自动记录）。全部参数只存 localStorage 显示偏好，不写研究数据；尊重 prefers-reduced-motion（300ms 淡入淡出降级，含运行时变化）；零新增依赖、零外网/图片资源。本轮由 DeepWorks 实际实施（真实测试 exit 全 0：Python 130、js-bootstrap 26、js-channel 97、js-motion 148）；同日外部首版真实页面核对不通过（browser-first/ 原样归档），DeepWorks 已按六项缺陷最小修复；外部第二轮性能仍不通过（browser-round2/ 原样归档），DeepWorks 已做 Canvas 预栅格化针对性降本（近/中/远星点+微光预绘 3 个有界图层、选星单独共享元素、吸积盘预绘纹理只旋转/缩放、首帧负值按同帧派发记 0、自动档保守起步实测升降、首页图例改冷白A/蓝白B），真实测试 exit 全 0（js-motion 148 / js-channel 97 / js-bootstrap 26，本轮未改 Python 未重跑）；外部固定视口复测与本人审美验收仍待进行；暂未提交 Git。

UI 自第二輪起按真實瀏覽器逐輪重做：第二輪資料鍵通道／首頁重排／星圖／灰階雙條，第三輪首頁角色星雲、群組多選隔離、卡片邊綁定、過期守門（真實瀏覽器核對通過，[核對檔](../experiments/ui-redesign-platform-2026-11-12/browser-round-3/ui-redesign-round3-browser.json)），第四輪種子索引移入全局側欄、首頁星圖與 B 票並排、窄頁橫溢修正與文件整理（研究資料不變；真實瀏覽器技術/版面驗收通過，證據 [browser-final](../experiments/ui-redesign-platform-2026-11-12/browser-final/ui-redesign-final-browser-qa.json) 含桌面/深色/手機三張實拍，由外部驗收工具實際操作），第五輪界面簡體中文化。第五輪簡中界面技術驗收已由外部工具通過（[核對檔](../experiments/ui-simplified-platform-2026-11-13/browser-final/ui-zh-cn-browser-qa.json) 與桌面/手機/DeepWorks 會話內嵌預覽三張截圖，原樣歸檔；通過結論來自外部驗收報告），研究者本人審美驗收仍待進行。瀏覽器驗收為外部工具操作，不冒稱 DeepWorks 執行。設計契約見 [ui-design-contract.md](ui-design-contract.md)；各輪實際執行記錄在 [experiments/ui-redesign-platform-2026-11-12/](../experiments/ui-redesign-platform-2026-11-12/) 與 [experiments/ui-simplified-platform-2026-11-13/](../experiments/ui-simplified-platform-2026-11-13/)。

## 開啟與重啟

本機服務運行時可開啟 [總覽](http://127.0.0.1:8767/)。關機或停止服務後，在專案根目錄執行：

```powershell
python -m src.trace_viewer --port 8767
```

只使用 Python 標準庫，不需要安裝網頁框架、模型套件或前端依賴。若 PATH 沒有 Python，本機已驗證的命令是：

```powershell
Set-Location C:/Users/lenovo/Desktop/s/Trace-Emergence-Lab
& C:/Users/lenovo/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe -m src.trace_viewer --port 8767
```

端口已被使用時，先查看原服務，或指定另一個端口並開啟相同端口的網址。服務僅綁定127.0.0.1；不對區域網路發布。舊 8765 是更早的後端，不具 overview／network／snapshot／card 等新檢視 API，不能作為現行入口。注意：已運行的舊 8766 進程是上一輪代碼（靜態白名單沒有 motion.js，/motion.js 會 404），需要重啟後才生效；本輪新起的 8767 進程為現行入口。

## 可以核對什麼

總覽呈現全部20對：B票差4正、3零、13負。三個並列入口是正差seed5（49→57）、零差seed13（45→45）、負差seed2（64→56）；seed19等其餘種子可從總表進入。這是既有結果的描述，並列入口不代表隨機抽樣。

點進種子後可過濾流失、補入或兩組票型相同的角色，全部120人均可查。角色頁並排呈現累計收件、含初始卡的不同P數m、新增不同P數m−1、分數及末輪選票；另可展開t0加10輪的資訊／投票表。共同卡支持A；每張不同P為B加2，個人m≥4投B，群體B至少61票。這個投票規則保持凍結。

九張卡均可點選。首次到達鏈追至合成初始化持有人；每一條送達邊可展開另一條件同輪、同發送者的訊息與輪初持卡池，再查看原訊息、trace相對位置、JSON定位及SHA256。未接觸的卡明確顯示沒有路徑，不生成替代故事。初始已持有的卡顯示t0，不把重複收件當首次到達。

例子：輸入 [seed2／role-01／P2](http://127.0.0.1:8766/#/seed/2/role/role-01/P2-L1) → 讀取已核對的原軌跡及角色診斷 → 顯示兩組同收12則，但不同P為4／3、末輪票B／A；均等組P2路徑為role-36@t0→84@t5→01@t6，回饋組未到達。展開第6輪可核對同一sender84在回饋條件寄給01的是已知C3。這是可定位的路徑見證，不是唯一必要因果鏈。

零差也能下鑽：seed13雖然票數45→45，仍有11人流失與11人補入，不能把淨差零解釋為每個角色都不變。

## 資料與程式邊界

後端是 [trace_viewer.py](../src/trace_viewer.py)，前端是本地HTML／CSS／JavaScript，無CDN或外部請求。後端不import模型、不呼叫run_simulation。它從原q敏感性復驗索引引用40份q1 trace，並讀取全種子只讀診斷。啟動時核對配置、材料、模型、摘要、CSV及明細指紋；trace首次讀取時再核對gzip／原JSON指紋及種子、β、q、人口、輪數、版本等元資料。所解析的是同一份已核對位元組，trace快取最多4份。

API僅支援GET／HEAD；POST、PUT、PATCH、DELETE、OPTIONS返回405。不提供執行、編輯、上傳或任意檔案讀取端點。靜態檔使用固定清單，未知路徑404、錯誤參數400；缺來源或指紋不符時停止啟動／回應來源錯誤，不以零或假資料補足。查詢重複參數（包括空值）被拒絕。

來源面板列凍結配置commit及逐檔驗證；本地manifest自身沒有額外外部簽章錨定，指紋核對證明與已記錄來源一致，不能聲稱防止整套來源被共同替換。只讀快照也不代表即時監測外部檔案更新。

q=1的新收到卡全部採納是合成模型假設；收到、採納狀態與現實相信仍須區分。頁面呈現模擬內資訊與票數，不能稱為現實個人的渠道、動機或真相。流失／補入是兩條件末輪票的比較，不是在同次軌跡中遺忘或改信。

## 真實建構、失敗與驗證

我讓DeepWorks在既有「E06 校验器调度与失败停止探针」會話實際建立後端、前端及25項新測試，並執行全套104項測試與28次HTTP冒煙請求；子程序退出0。[實際任務](../reports/viewer-review-2026-11-12/deepworks-viewer-task.txt) · [平台執行](../experiments/viewer-platform-2026-11-12/execution.json) · [當時來源快照](../reports/viewer-review-2026-11-12/platform-initial/)。原始HTTP通過沒有覆蓋瀏覽器互動，不把它寫成頁面驗收通過。平台長駐server尚在等待時被停止，沒有編造平台最終答覆或把後續獨立修正記成平台重驗。

獨立實測先發現角色頁DOM引用失效、卡片未接載入、共用請求序號造成不同面板互相取消，以及role-100到119被誤拒。後端複核另發現缺必要指紋可漏檢、核對後再次讀取配置的窗口、無效時點值被默認為0等問題。保存原始畫面、來源、HTTP及7項回歸的6失敗／1錯誤；修正後111項通過。瀏覽器再發現共同卡持有人文字被當陣列計長度，保存單項失敗後改為明確120人清單及數目，最終112項通過。平台新測試中錯把合法role-100當非法的案例已更正，原版仍在快照。

- [最終112項測試及實際退出0](../reports/viewer-review-2026-11-12/final-unittest.json)：79項原有＋25項平台新增＋8項針對實際缺陷的回歸。原引擎測試仍會執行測試樣例，不能把全套測試說成完全沒有模型函式呼叫；沒有新增正式研究樣本。
- [獨立HTTP審核](../reports/viewer-review-2026-11-12/final-http/live-http-audit.json)：118次請求、1137項語義核對，20個種子、8位角色、72張卡，直接比對原trace、原訊息、對照訊息、發送池、門檻及來源定位；[實際退出0](../reports/viewer-review-2026-11-12/final-http-execution.json)。寫文件前，原504個已追蹤檔案全部不變。
- [瀏覽器實測](../reports/viewer-review-2026-11-12/viewer-browser-qa.json)：正／零／負案例、seed19、role-100、卡片對照、快速切換及來源面板；最終驗證期間無新增控制台錯誤。早期錯誤保留，不冒稱歷史記錄為空。窄螢幕單欄核對後已重置臨時尺寸。這些是已觀察操作，並非窮盡所有並發時序的證明。
- [最終畫面](../reports/viewer-review-2026-11-12/viewer-final.png) · [窄螢幕畫面](../reports/viewer-review-2026-11-12/viewer-mobile.png) · [修正前畫面](../reports/viewer-review-2026-11-12/before-ui.png)。沒有正式使用者回饋或使用者親自操作的驗收紀錄。

測試可在專案根目錄重跑：

```powershell
python -m unittest discover -s tests -t . -v
```

另開服務後，可將獨立HTTP審核寫到尚不存在的新目錄；不要覆寫歷史證據：

```powershell
python reports/viewer-review-2026-11-12/audit_live_viewer.py --output-dir reports/viewer-recheck-001
```

它會核對原基線資料／程式不變；本輪六份進度文件及.gitignore的預期更新不視為研究資料變動。若將來正式修改受保護來源，應建立新基線，不改舊證據來湊通過。

已跑通：這份固定q1批次的本機查閱。待驗收：我實際使用後的易用性與展示流程。尚未實作：新實驗執行、證據編輯、配置變更、LLM行為或現實事件有效性。下一步先以正／零／負三類各走一次展示驗收，記錄實際問題，再決定是否擴充。
