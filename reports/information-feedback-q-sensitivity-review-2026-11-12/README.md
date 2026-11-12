# q 敏感性：來源失敗、修正與獨立複核

我保留第一批原校驗失敗與正確模型軌跡，不把錯誤判定改寫成模型失敗。first-validation-failure 是停止平台重跑後保存的完整快照；其 manifest/execution 仍是原先退出1、38個單次校驗誤判，所有80個函式status都是ok。原driver另有未即時停止的實作問題，詳見 validation-correction.json。

快照中的 run_batch.py 已是平台修正後版本，與原manifest中的初版driver hash不同；初版完整源碼未在平台改寫前保存，不能聲稱保存了其原件。可核對的初版錯誤條件、原manifest/log與修正後source分開記錄。平台修改條件後曾在原目錄嘗試重跑，已停止；沒有完整退出證據，不能給出完成次數，也不計任何新增獨立樣本。快照80份原JSON／gzip hash均與初次results匹配。

audit.json / audit_q_sensitivity.py 為另一份只讀核對程式與實測結果，沒有導入或執行模型。逐則重算120份trace（80份新條件、40份原基準），包括SHA256亂數、投遞抽樣、首次接觸／採納、K/B、分數、票數、Gini、跨q不變量、20種子區塊的全部9類對比×4指標與bootstrap。來源完整新資料為96000訊息、105600列個體時點；原driver因誤判而少算「成功」資料，不能用其錯誤成功計數代替實際數量。

核對重跑（只讀，不執行模型；第三個路徑為新輸出目錄）：

```powershell
python reports/information-feedback-q-sensitivity-review-2026-11-12/audit_q_sensitivity.py . reports/information-feedback-q-sensitivity-review-2026-11-12/first-validation-failure C:/path/to/new-audit
```

本核對也會核對 reports/information-feedback-q-plan-review-2026-11-12/prior-artifact-hashes.json 的228份舊程式、測試、資料、實驗、報告與原凍結協議；這些原件保留不變。

配對差先由整數B票數、採納卡總數形成精確分數，再轉為浮點輸出，避免數學上為零的交互差被1e-17殘差錯計為正／負。這只修正統計運算，不改模型、種子或研究對比；bootstrap分析種子與方法不變。source分析原件保留，可核對數值容差與符號計數修正。

deepworks-task.txt 與 deepworks-revalidation-task.txt 保存實際送入既有DeepWorks會話「E06 校验器调度与失败停止探针」的任務文字；執行證據以真實工具產物與退出碼為準，不以提示詞冒充執行。
