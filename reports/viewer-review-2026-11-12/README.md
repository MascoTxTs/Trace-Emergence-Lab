# 本機只讀頁：真實修正與驗證證據

我保留DeepWorks初版及後續獨立審查的分界，沒有改原研究資料。操作說明、例子與限制見 [local-viewer](../../docs/local-viewer.md)。

| 狀態 | 原件 |
| --- | --- |
| 平台實際初版104測試／28次HTTP、退出0 | [execution](../../experiments/viewer-platform-2026-11-12/execution.json)、[acceptance](../../experiments/viewer-platform-2026-11-12/acceptance.json) |
| 平台交接時的程式／測試／執行快照 | [platform-initial](platform-initial/) |
| 修正前角色100被拒與當時backend來源 | [before-http](before-http/) |
| 修正前真實瀏覽器失敗 | [畫面](before-ui.png)、[原控制台記錄](viewer-browser-qa.json)內歷史error |
| 7項回歸：6失敗／1錯誤，退出1 | [before-regression](before-regression.json)、stderr原件 |
| 第一次獨立修正後111項通過 | [after-unittest](after-unittest.json) |
| 共同卡欄位錯誤：單項失敗 | [before-holder](before-holder.json)、[當時來源](before-holder-fix.py) |
| 最終112項通過，退出0 | [final-unittest](final-unittest.json)、[stderr](final-unittest.stderr.log) |
| 獨立HTTP 118次／1137項核對，退出0 | [執行](final-http-execution.json)、[結果](final-http/live-http-audit.json)、[原響應gzip](final-http/live-http-captures.json.gz) |
| 瀏覽器正／零／負、角色、卡片、切換、來源及窄螢幕 | [QA](viewer-browser-qa.json)、[最終畫面](viewer-final.png)、[窄螢幕](viewer-mobile.png) |

根目錄的live-http-audit.json與captures是可重用審核器歸檔前首次實測；final-http為歸檔後再次實際執行的獨立審核，兩者響應內容hash相同。viewer-reference.json由prepare_viewer_reference.py先直接讀取原trace形成，沒有以viewer自身輸出當期望值。原選例器保留當時本機路徑；可重跑的audit_live_viewer.py從本報告讀期望值並直接比對原trace，不import模型／viewer。

viewer-before-tracked-hashes.json記錄本輪起點504份已追蹤檔案。HTTP核對時它們全部不變；publication-check另核對文件寫入後，只有事先列明的六份進度文件及.gitignore變更。原資料、規則核心、研究配置、舊測試及歷史實驗不改。artifact-manifest記錄本目錄產物hash，排除其自身與publication-check，不宣稱有外部簽章。

DeepWorks實際任務是deepworks-viewer-task.txt；工作區uploads兩份自動貼文與它相同，未把重複runtime目錄當交付。平台會話仍為「E06 校验器调度与失败停止探针」，內容包含本輪viewer建構，不能只按標題推斷範圍。後續獨立修正沒有冒充平台執行或使用者回饋。
