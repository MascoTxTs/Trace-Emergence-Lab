# E06：DeepWorks 工具調度與拒絕分支驗收

日期：2026-11-12（Asia/Taipei，UTC+8）。狀態：本固定樣例已跑通。

我要求 DeepWorks 真正執行既有校驗器，讓正常配置通過、錯誤配置停止。Codex 操作 DeepWorks 下達任務，DeepWorks 建立調度腳本並使用執行工具呼叫 Python；Codex 隨後在會話外獨立核對磁碟產物，沒有再執行校驗器來冒充平台成果。

## 工作區與真實會話

- 目前實體專案：`C:/Users/lenovo/Desktop/s/Trace-Emergence-Lab`。原有 `个人项目/Trace-Emergence-Lab` 路徑已不存在，Codex 沒有搬移專案。
- 我親自在 DeepWorks 授權目前目錄並建立工作區；舊失效工作區及其歷史會話保留。
- DeepWorks v1.5.1，畫面顯示模型 DeepSeek-V4-Pro。新工作區的真實會話標題為「E06 校验器调度与失败停止探针」。目前沒有取得可分享會話 URL，請從平台側欄開啟核對；不編造連結。
- 使用既有 Python 3.12.14，未安裝依賴、未修改原校驗器／候選／材料／Skill。

## 實際結果

| 分支 | 輸入 | 校驗器退出碼 | 產物 |
| --- | --- | --- | --- |
| 正常 | 原候選逐位元組副本 | 0 | stdout 只有 door_opened_at=09:12、pickup_deadline=10:30；stderr 空；產生 admitted-config.json。 |
| 故障 | 僅在 config_record_ids 加入 kits_received_count | 1 | stdout 空；stderr 為 REJECTED: config_record_ids: incorrect partition；沒有 admitted-config.json。 |

DeepWorks 先把腳本寫入 `platform-probe-2026-11-12/run_probe.py`；腳本避開已存在目錄，因此本次結果放在 `platform-probe-2026-11-12-2`，後來也把腳本複製進結果目錄。`-2` 是目錄避重，不代表修訂了候選或第二次校驗實驗。原有產物沒有被覆寫。

- [執行總表與前後雜湊](../experiments/e06/platform-probe-2026-11-12-2/manifest.json)
- [正常分支命令與退出碼](../experiments/e06/platform-probe-2026-11-12-2/success/execution.json) · [准入配置](../experiments/e06/platform-probe-2026-11-12-2/success/admitted-config.json)
- [故障分支命令與退出碼](../experiments/e06/platform-probe-2026-11-12-2/failure/execution.json) · [拒絕原因](../experiments/e06/platform-probe-2026-11-12-2/failure/stderr.txt)
- [Codex 獨立產物複核](../reports/e06-platform-review-2026-11-12.json)

Codex 比較了完整 JSON 物件，確認故障副本只有預定 ID 加入；正常副本與原件位元組一致，准入檔與 manifest 保存的實際 stdout 位元組一致，三份原件的當前雜湊也與執行前後紀錄一致。Codex 的首次嚴格位元組複核發現 stdout.txt 因 Windows 文字寫入多了一個 CR；兩檔解析內容相同，原始探針檔保留並記錄此差異，不將文字備份稱為逐位元組原始輸出。正常／故障校驗器耗時分別為 0.172／0.141 秒；這不是 DeepWorks 任務總耗時或吞吐基準。積分未核實，不填估計值。

## 邊界與下一步

輸入→處理→輸出：把仍為 UNKNOWN 的物資數加入准入名單→DeepWorks 調用既有 E06 校驗器→退出碼 1 且不產生准入配置；該分支保留拒絕原因後結束，DeepWorks 仍可完成審計報告。

本次證明 DeepWorks 能調度本機校驗工具並在這個錯誤案例不放行。尚未有模擬消費者，不能宣稱完整模擬流程已驗證停止，也沒有驗證任意材料的語義正確性或知識庫檢索。調度腳本屬一次性探針：總腳本最終固定返回 0，故障分支無條件不產生准入檔；正式工作流需把任意分支的真實退出碼連到通用准入規則，並讓驗收條件不符時總驗收非零。本次以各分支 execution.json、原始輸出及獨立核對判定，不把總腳本 0 當成成功證據。

推薦下一步：在不改研究規則下，將探針整理成單一輸入的可重用配置閘門，只有校驗成功才交付准入檔，並用正常／故障案例驗證；保留目前探針原件。Hidden Profile 與 120 人實驗仍待我確認，不因此自動啟動開發。
