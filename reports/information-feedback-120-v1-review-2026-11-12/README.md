# 120 人 v1 獨立複核紀錄

我在文件更新前對全部已存軌跡進行獨立只讀核對，沒有再次執行模型。audit.json 保存實際通過結果，含 40 次摘要、20 個配對差、逐輪接收人數與兩個角色範例；完整逐人時序仍在 experiments 的 gzip trace。audit_formal_feedback.py 是實際執行的核對程式，未導入模型核心。

formal-feedback-baseline.json 是事前凍結 commit ad2cad1cf74ff6de09ffde09f515ea2444992ebc 的 196 個已追蹤檔案雜湊。核對當時全部未變；之後才按結果更新 README、docs 與本複核資料。原文字報告四個 k/b 均值誤植，原文及更正表均保留，analysis.json 與原始軌跡正確且未修改。

核對程式也會嚴格核對全部事前檔案，因此直接在已更新文件的最新工作區重跑會因文件變更而停止，這不是原始實驗失敗。完整回放核對方式：在另一個乾淨目錄檢出凍結 commit，將本結果目錄 experiments/information-feedback-120-v1-2026-11-12 原樣複製到該目錄；核對程式與 baseline 放在同一目錄，再執行：

```powershell
python audit_formal_feedback.py C:/path/to/frozen-checkout C:/path/to/frozen-checkout/experiments/information-feedback-120-v1-2026-11-12 C:/path/to/new-audit-output
```

這個命令只讀軌跡，不會再次運行 40 次模擬。批次 run_batch.py 只允許原來的新輸出路徑；若需模型重跑，先建立新批次，避免覆寫本次結果。不要把歷史失敗或回放計入 20 個配對種子。
