# seed2/19 q1只讀診斷

我按已確認的兩個種子讀取四份既有trace，新增此分析目錄。沒有導入模型、調整配置、執行模擬或修改來源檔。diagnosis.json記錄來源hash與全部逐人對比／首次到達見證；四個CSV供逐人、逐輪與同發送位置核對。

在專案根目錄以標準庫Python重跑，輸出目錄必須尚不存在：

```powershell
python reports/seed-2-19-q1-diagnosis-2026-11-12/diagnose_vote_thresholds.py . C:/path/to/new-diagnosis
```

這只讀取既有results索引、q敏感性凍結配置、核心／材料hash及指定四份gzip trace；不呼叫run_simulation。輸出新的診斷JSON與CSV，來源前後hash不變。asserts核對q1 K=B、票制門檻、接觸計數、首次送達父節點必在較早輪已持卡、票數分解與訊息三類分割，以及相同hash選卡U對應實際卡片。

原始metadata：資料來自DeepWorks已執行的q敏感性批次，其初次校驗錯誤與後續只讀復驗詳見docs/information-feedback-q-sensitivity-results.md。本輪是會話外的只讀診斷，不冒充新的DeepWorks執行。

pre-document-tracked-hashes.json保存本輪寫入文件前64a7ebe版本所有已追蹤檔的hash。更新README與docs是本輪授權的進度紀錄；資料、程式、測試、凍結配置、舊實驗與報告應維持原hash。git保存本輪分析器、產物和文件；原資料不覆寫。

首次到達見證只定位一條已發生的取得鏈，根為合成初始化持有人，不能認定唯一必要原因。角色順序是numeric role-%02d，不能以字串排序把role-100移到role-11前。輸出CSV採UTF8 BOM，方便Windows直接開啟。


獨立資料核對也已通過：第二份程式直接從原trace核對CSV與75位流失／補入角色的首次到達見證，不import主分析器。重跑會更新本目錄的independent-check.json，不改來源資料：

```powershell
python reports/seed-2-19-q1-diagnosis-2026-11-12/verify_seed_diagnosis.py .
```

[獨立核對結果](independent-check.json) · [實際命令與退出碼紀錄](execution-record.json)。pre-document檔案雜湊快照採集於只讀分析完成後、寫入專案文件前；原始trace在分析開始與結束另有相同hash核對，兩種時點不混寫。
