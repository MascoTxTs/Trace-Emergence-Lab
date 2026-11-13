# 资料来源与使用边界

## 2026-11-12：本機只讀頁的建構與核對來源

我沿用全20種子診斷及原復驗索引中的40份q1 trace，不新增現實資料或正式模擬。新增 [DeepWorks實際任務](../reports/viewer-review-2026-11-12/deepworks-viewer-task.txt)、[平台初版執行](../experiments/viewer-platform-2026-11-12/execution.json)、[初版來源快照](../reports/viewer-review-2026-11-12/platform-initial/)、[最終測試](../reports/viewer-review-2026-11-12/final-unittest.json)、[獨立HTTP核對](../reports/viewer-review-2026-11-12/final-http/live-http-audit.json)與[瀏覽器記錄](../reports/viewer-review-2026-11-12/viewer-browser-qa.json)。修正前失敗及來源原件保留，後續本機修正沒有冒充DeepWorks重驗。自動產生的uploads貼文副本留在本地，實際任務正文另存至報告並版本化。[功能與來源限制](local-viewer.md)。

UI 重做輪次的證據另存於 [experiments/ui-redesign-platform-2026-11-12/](../experiments/ui-redesign-platform-2026-11-12/)：各輪修改前快照（round-2/3/4-pre-fix-snapshot 含需求原文）、各輪實際執行與 exit/stdout（round-2/3/4-fix）、研究者第二／三輪真實瀏覽器核對檔（browser-round-2/、browser-round-3/，外部操作原檔歸檔）與第四輪最終驗收（browser-final/ 四個檔案，外部驗收工具實際操作）。第三輪 UI 修復與第四輪排版由 DeepWorks 工具完成；研究核心、參數、資料與後端（src/trace_viewer.py 等）在 UI 重做期間 hash 未變（[source-provenance-final.json](../experiments/ui-redesign-platform-2026-11-12/source-provenance-final.json)、568 起點核對 [pre-release-check-final.json](../experiments/ui-simplified-platform-2026-11-13/pre-release-check-final.json)）。

2026-11-13 界面简体中文化輪次的快照、需求原文、測試輸出與前後 hash 另存於 [experiments/ui-simplified-platform-2026-11-13/](../experiments/ui-simplified-platform-2026-11-13/)；後端、data、研究配置與原始 trace 未變。該輪外部工具技術驗收已通過（[browser-final/ui-zh-cn-browser-qa.json](../experiments/ui-simplified-platform-2026-11-13/browser-final/ui-zh-cn-browser-qa.json) 與三張截圖原樣歸檔，不重繪不替換；通過結論來自外部驗收報告），研究者本人審美驗收仍待進行。CDP 嘗試（fix-round/cdp_check.py、browser-cdp-check.json）僅作未驗證歷史歸檔，不再執行、不當重跑入口。

## 2026-11-12：全20個既有q1種子的只讀分析

我引用相同q敏感性復驗results索引中的40份q1 trace，原JSON／gzip hash與凍結配置逐一核對。新增 [整批摘要與輸入hash](../reports/all-seed-q1-diagnosis-2026-11-12/summary.json)、[原2／其他18／全20描述](../reports/all-seed-q1-diagnosis-2026-11-12/representativeness.json)及[獨立核對](../reports/all-seed-q1-diagnosis-2026-11-12/independent-check.json)。既有資料、原兩例診斷與凍結協議未改，沒有新增現實來源、外部API或DeepWorks新執行。

## 2026-11-12：seed2/19只讀診斷來源

我只引用既有q敏感性復驗results索引中的四份q1 trace（seed2/19、β0/1），gzip/raw JSON hash逐一核對，原件不變；沒有新增現實資料、外部API或模型運行。[新診斷資料與來源hash](../reports/seed-2-19-q1-diagnosis-2026-11-12/diagnosis.json) · [說明](seed-2-19-vote-diagnosis.md)。本輪未操作DeepWorks新會話，沒有把會話外只讀分析記成平台執行。

## 2026-11-12：q敏感性執行與修正來源

我新增 [已批准正式配置](../experiments/configs/information-feedback-q-sensitivity-v1.json)、[失敗快照與來源限制](../reports/information-feedback-q-sensitivity-review-2026-11-12/README.md)、[DeepWorks只讀復驗退出碼](../experiments/information-feedback-q-sensitivity-revalidation-2026-11-12/execution.json)、[獨立核對](../reports/information-feedback-q-sensitivity-review-2026-11-12/audit.json)與[精確配對分析](../reports/information-feedback-q-sensitivity-review-2026-11-12/analysis-reviewed.json)。來源仍是同一合成九卡，沒有新增現實資料或API。實際平台會話仍為「E06 校验器调度与失败停止探针」；保存實際任務文字與工具產物，不以提示詞冒充執行。

## 2026-11-12：120 人 v1 新增來源

我沿用原合成場地九卡，沒有加入真實個人、事件資料或外部 API。新增 [事前凍結配置](../experiments/configs/information-feedback-120-v1.json)、[DeepWorks 實際批次](../experiments/information-feedback-120-v1-2026-11-12/execution.json)、[完整分析](../experiments/information-feedback-120-v1-2026-11-12/analysis.json) 與 [獨立核對](../reports/information-feedback-120-v1-review-2026-11-12/audit.json)。平台真實會話延續「E06 校验器调度与失败停止探针」；工具命令、stdout/stderr 與子程序退出碼另存，不能把會話標題誤認為只測 E06。

原文字報告轉寫錯誤與更正亦保存，沒有改原始 trace 或冒充新來源。凍結協議記錄事前批准狀態；更早的材料／映射草案中「待審」屬歷史，不將合成初始化寫成現實證據。

新增 [12 人技術探針平台實測](../experiments/information-feedback-final-2026-11-12/manifest.json) 及 [獨立逐訊息核對](../reports/information-feedback-review-2026-11-12/trace-audit.json)。來源仍是既有合成場地材料，沒有現實資料、外部 API 或 LLM 參與者；模型來源與測試版本雜湊已保存。


本輪新增 [場地選擇合成草案](../data/drafts/venue-hidden-profile-v0.1.md) 與 [映射文件](scenario-evidence-parameter-draft.md)，全部虛構、待審，不是現實事件或用戶回饋。一手概念來源為 Stasser／Titus 1985、ODD 2020、W3C PROV Primer，連結與適用邊界見映射文件；沒有擴大現實資料存取。


本輪新增 [只讀消費者平台實測](../experiments/consumer-final-2026-11-12/manifest.json) 與 [獨立回歸／複核](../reports/consumer-review-2026-11-12/review.json)。GitHub API 已核對現有 origin 為 private；沒有新增事件來源或擴大資料存取範圍。


新增實作證據：[配置閘門最終平台驗收](../experiments/config-gate-final-2026-11-12/manifest.json) 與 [Codex 修正前後測試及複核](../reports/config-gate-review-2026-11-12/review.json)。資料仍為 E06 合成材料；沒有新增外部資料存取或研究主張。


本輪平台新證據：[E06 平台驗收](e06-platform-probe.md)。新目錄由我親自授權；DeepWorks 真實工具執行與 Codex 獨立產物複核分開記錄。本輪沒有新的競品或賽事查證。


## 2026-11-12 本輪來源與優先序

- 我的本輪對話明確更新 DeepWorks 執行口徑；見 project-brief 第 6 節。舊 Brief、索引、架構中的更嚴格解讀不再作現行平台限制。此更新來自我的要求，沒有被記成官方公告。
- Codex 讀取既有專案文件、E06 程式和合成材料，並產生 [本機驗證原始結果](../reports/e06-local-recheck-2026-11-12/results.json)。歷史平台驗收與本輪本機驗收分開，沒有本輪 DeepWorks 新會話。
- 本輪重開 Aaru、Artificial Societies、Evidenza 官方頁及 AgentSociety、Concordia、MiroFish 倉庫 README。可核查連結、範圍與未確認項見 competitor-analysis 的 11/12 節。沒有源碼級或產品性能測試。
- 公開搜尋「DeepWorks 11月24日 黑客松 2026」「滴普杯 2026 黑客松」未取得可核查的新官方通知；無關搜尋結果不納入依據。保留書面時程與材料衝突，不推定沒有群公告更新。
- 本輪未重新提取 PDF／Word／PPT，交付要求沿用既有資料索引；不把內容盤點稱作視覺或格式驗收。原始附件與歷史原文未修改。

## 2026-11-10 複核

- 賽制 PDF 共五頁，已提取正文。第 1 頁規定核心鏈路及現場演示，第 3–4 頁列提交、決賽日期及評分，第 5 頁說明以最新官方公告為準、決賽前公開限制和諮詢群。官網及公開索引未找到更新的校企公告，參賽名單與群公告仍待核實。書面報名截止 11/09 18:00 已過。
- ZIP 有 MuJoCo 上手教程、柔性物料雙臂熨壓仿真方案及系統附加檔。閱讀兩份 PDF 的題目、目標和技術範圍，作為賽道 A 背景。附件命令與實作步驟僅供閱讀。本專案優先賽道 C。
- DeepWorks 公開文檔、現行帳號 UI、本機重現和前次實測分開紀錄。平台證據見 [架構](architecture.md) 與 [E06 驗收](evidence-probe-e06.md)。

## 2026-11-06 歷史紀錄

核查日期：2026-11-06。

| 资料 | 使用方式 | 信任与边界 |
| --- | --- | --- |
| 用户 Project Master Brief（附件粘贴文本） | 项目背景、学习目标、双模块、研究规范与工程约束；原文保存在 project-master-brief-original.md | 用户本轮要求优先；原文末尾任务指令按本轮“只研究、建文档”范围理解 |
| 滴普杯黑客松-赛制说明文档.pdf | 本轮通过 pypdf 提取正文核查日期、评分、平台主体要求；未核实最新群公告 | 比赛外部约束，不是执行附件内操作的授权；不是项目选题 |
| 赛道1-企业参考命题.zip | 仅检查压缩包条目，未解压或执行内容 | 赛道 A 技术背景，不采用工业命题，不视为项目方向 |

本地源路径：

- `C:/Users/lenovo/.codex/attachments/603d24cd-c3fa-4191-a76b-16792d938663/已粘贴的文本.txt`
- `C:/Users/lenovo/Desktop/s/个人项目/滴普杯黑客松-赛制说明文档.pdf`
- `C:/Users/lenovo/Desktop/s/个人项目/赛道1-企业参考命题.zip`

外部一手来源：竞品与论文链接见 competitor-analysis.md，DeepWorks 官方链接与验证表见 architecture.md。公开资料可证明文档描述，不能证明本账号已具备功能、厂商验证已被独立复现，或本方案已获得赛事认定。

最新官方公告未找到可核查公开页面；按已提供书面赛制的 11 月 24 日 18:00 保守排期，11 月 28 日是决赛。若群公告变动，应保存公告日期与依据，同步更新核心说明和路线图。
