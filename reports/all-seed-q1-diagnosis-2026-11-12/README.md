# 全20種子q1只讀診斷

我沿用上一輪方法，對其餘18個既有種子做相同分解，再與原2例合併。這個目錄不覆寫舊分析，不import規則核心、不呼叫run_simulation，不更改實驗參數。人口／訊息仍來自已存40份q1 trace；沒有新模擬樣本或DeepWorks新執行。

從專案根目錄用標準庫Python重跑，new-output必須尚不存在：

```powershell
python reports/all-seed-q1-diagnosis-2026-11-12/diagnose_all_q1_seeds.py . C:/path/to/new-output
python reports/all-seed-q1-diagnosis-2026-11-12/assess_all_seed_diagnosis.py C:/path/to/new-output .
python reports/all-seed-q1-diagnosis-2026-11-12/verify_all_seed_diagnosis.py . C:/path/to/new-output
```

分析器只把原2例迴圈擴到0–19，保留同一門檻／送達見證方法，並為大型明細使用確定性gzip。原2例摘要、全部逐人對比與見證另作完全相等檢查。評估器分原2／其餘18／全部20，列出方向、範圍、個案排序與反例；不作新的p值、顯著性或外推。核對器直接讀原trace，不import主分析器，另用兩兩絕對差核對收件Gini。

summary.json與representativeness.json可直接打開；seed-comparison.csv與role-comparison.csv採UTF8 BOM，供Windows直接讀取。大型JSON/CSV.gz可用下列標準庫方式查看，不寫回來源：

```python
import gzip, json, csv, io
from pathlib import Path
p = Path("reports/all-seed-q1-diagnosis-2026-11-12")
detail = json.loads(gzip.decompress((p / "diagnosis.json.gz").read_bytes()))
with gzip.open(p / "role-rounds.csv.gz", "rt", encoding="utf-8-sig", newline="") as f:
    for row in csv.DictReader(f):
        if row["seed"] == "10" and row["role"] == "role-00":
            print(row)
```

原始hash與輸入來源在summary.json；全明細gzip及解壓JSON各自hash亦在summary。pre-document-tracked-hashes.json採集於分析完成後、寫入文件前，對應4afac9e；主分析另核對實際來源在讀取前後hash未變。文件是本輪授權的進度更新；原資料、模型、配置、實驗、舊報告與舊診斷均保持原位元組。

首次到達鏈是一條觀察見證，根是合成初始化持有人，不等於唯一必要因果來源。相同sender/round是共用外生亂數位置，兩條件的卡池／收件者可不同。各人資料使用數字角色順序，沒有改人口或初始化。所有零差與正差均保留，種子－角色紀錄不當獨立受試者。


[獨立核對](independent-check.json) · [實際命令與退出碼](execution-record.json) · [產物／解壓位元組hash](artifact-manifest.json)。執行的是本機只讀分析，不記為DeepWorks新執行；所有新輸出均由實際命令產生，未預寫成功。
