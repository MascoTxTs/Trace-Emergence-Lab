# q 敏感性 v1：結果、校驗修正與驗證

2026-11-12。**已執行、已復驗、已獨立核對。**我先確認並以45feaaa事前凍結規則，再讓DeepWorks實際完成q0.5／1的80個新條件運行；原q0.8的40次按hash引用。合併分析是20個完整配對種子區塊，不是120個獨立樣本。原v1配置與結果不變。

## 結果

| q | 均等 β0：平均B票比例 | 回饋 β1：平均B票比例 | β0選B | β1選B |
| --- | --- | --- | --- | --- |
| 0.5 | 8.50% | 9.58% | 0/20 | 0/20 |
| 0.8 | 27.12% | 26.79% | 0/20 | 0/20 |
| 1.0 | 44.21% | 42.00% | 2/20 | 0/20 |

其餘均選A，無人投C。q1／β0選B的是seed2（A/B/C=56/64/0）及seed19（57/63/0）；同兩個種子的β1分別是64/56/0、62/58/0，皆選A。q1時平均損失為β0 4.5、β1 5；其餘條件皆5。提高q在部分種子改變群體選擇，但完全採納仍未普遍選出完整資訊最優B。這只支持本固定合成設定下的結果。

q1的回饋−均等B票比例配對差均值為−0.022083（約−2.21百分點），探索性95%區間[−0.040833, −0.001667]；B命中差−0.10，區間[−0.25, 0.00]。不把少兩次選B稱為已確證的普遍負效應。資訊取得正回饋在本批未帶來更好的群體選擇，反向結果照實保留。

## 規模與狀態

- 每次人口120、實際LLM角色0；10輪，發送／投票角色每輪各120。實際接收者β0每輪65–87、β1為64–87；逐人、逐輪K/B、訊息、資訊增量、採納、分數與票全部保留。DeepWorks建構使用模型，與模擬人口中的LLM角色數分開。
- 本次新條件80份trace含96000則訊息、105600列個體時點（含t0）；舊40份為引用。獨立核對涵蓋合計120份trace、144000則已存訊息。復驗沒有新增模型運行。
- 固定seed/β跨q，K、投遞、接觸計數完全一致；B集合巢狀、q1時B=K、B票隨q非遞減。這些是預先由規則推出的正確性條件，不是實驗新發現；實際票數增幅與是否跨過61票門檻才是本次觀察。

## 錯誤與修正，原始失敗保留

初版批次把「當選B須至少61票」錯寫成「q1必須至少61票」，把38個合法選A的結果誤判。原80次模型函式均正常返回，但初版批次退出1；它也沒有按約定在第一個校驗失敗時立即停止，而是繼續完成80次後匯總失敗。這是批次控制的缺陷，不能寫成模型失敗或整批初次成功。

平台在診斷時曾修改原driver並嘗試同目錄重跑，已停止；缺完整退出證據，完成次數未知，不計入樣本。原初版完整source未在平台改寫前保存，manifest保留其hash；失敗快照內run_batch.py是修正後source，沒有冒充初版。快照的退出1、原始狀態、分析、log與80份trace均保留，所有trace仍與初次results的原JSON／gzip hash相符。

我讓DeepWorks另建只讀復驗器，從已存80份新trace與40份舊基準重算，不呼叫模型。真實子程序退出0，190項檢查全部通過；38個原誤判保留為historical_validation_failures，來源invariant_ok=false不改，另列reviewed_invariant_ok=true。

另一份獨立核對程式逐則重算全部120份trace的雜湊亂數、機率與抽樣、卡片、首次接觸／採納、K/B、分數、票數、Gini與跨q條件；再核對120筆來源、全部36組指標對比、逐seed差和bootstrap。原228份程式、測試、資料、實驗、報告及原協議hash均未變。原有79項測試在模型批次預檢中實際通過。

## 統計對比與數值核對

以下皆為B票比例的配對差（比例單位；乘100是百分點）。完整B命中、loss、平均b等四指標、逐seed原值與全部對比見複核JSON。20個完整種子區塊bootstrap10000次、seed20261112、重複choice索引並在全部對比共用、線性百分位2.5/97.5；這是探索性個別區間，未作多重比較校正，不主張p值或總體顯著性。

| 對比 | 均值 | 95%區間 | 正／零／負種子數 |
| --- | --- | --- | --- |
| q0.5-minus-q0.8-beta0 | -0.186250 | [-0.200000, -0.172083] | 0 / 0 / 20 |
| q1-minus-q0.8-beta0 | +0.170833 | [0.153750, 0.188333] | 20 / 0 / 0 |
| q0.5-minus-q0.8-beta1 | -0.172083 | [-0.189167, -0.154583] | 0 / 0 / 20 |
| q1-minus-q0.8-beta1 | +0.152083 | [0.139167, 0.165000] | 20 / 0 / 0 |
| beta1-minus-beta0-q0.5 | +0.010833 | [-0.002510, 0.024583] | 11 / 3 / 6 |
| beta1-minus-beta0-q0.8 | -0.003333 | [-0.023333, 0.015000] | 10 / 2 / 8 |
| beta1-minus-beta0-q1 | -0.022083 | [-0.040833, -0.001667] | 4 / 3 / 13 |
| interaction-q0.5-minus-q0.8 | +0.014167 | [0.000417, 0.027500] | 12 / 2 / 6 |
| interaction-q1-minus-q0.8 | -0.018750 | [-0.031667, -0.004583] | 3 / 3 / 14 |

原浮點分析在q0.5交互項的B票比例中把兩個數學零算成約±1.39e−17，使正／零／負計數為13/0/7；精確票數配對差為12/2/6。獨立核對先由整數票數及採納卡總數形成精確分數，再轉浮點，得到正確零值。全部36組均值與區間和來源分析在1e−12容差內一致；未改研究規則、模型或種子。來源JSON不覆寫，另存analysis-reviewed.json及paired-results-reviewed.json作本報告採用的數值版本。

## 可核對產物與重跑

- [正式協議](information-feedback-q-sensitivity-protocol.md)／[正式配置](../experiments/configs/information-feedback-q-sensitivity-v1.json)：事前凍結。
- [DeepWorks實際只讀復驗退出碼](../experiments/information-feedback-q-sensitivity-revalidation-2026-11-12/execution.json)／[190項檢查](../experiments/information-feedback-q-sensitivity-revalidation-2026-11-12/manifest.json)。
- [獨立完整核對](../reports/information-feedback-q-sensitivity-review-2026-11-12/audit.json)／[復核分析](../reports/information-feedback-q-sensitivity-review-2026-11-12/analysis-reviewed.json)／[逐種子配對](../reports/information-feedback-q-sensitivity-review-2026-11-12/paired-results-reviewed.json)。
- [原始失敗退出碼](../reports/information-feedback-q-sensitivity-review-2026-11-12/first-validation-failure/execution.json)／[校驗回歸與來源限制](../reports/information-feedback-q-sensitivity-review-2026-11-12/validation-correction.json)／[數值計數更正](../reports/information-feedback-q-sensitivity-review-2026-11-12/numerical-contrast-review.json)。
- [只讀核對重跑說明](../reports/information-feedback-q-sensitivity-review-2026-11-12/README.md)。歷史失敗driver不是目前重跑入口，不得再次寫入舊目錄。

例子：固定seed2、β0及同一K傳播 → 只把首次新卡採納q由0.8改為1 → B票由34增至64，群體由A改選B。接觸資訊路徑不變，採納與群體門檻改變；q1的β1仍只有56張B票。這個例子不是現實相信或渠道證據。

## 下一步建議（尚未執行）

只讀比較seed2與19在q1下的β0/β1逐人資訊門檻分布與傳播路徑，定位哪些角色失去或取得B票。不改參數、不再掃q求效果，先把已有反向結果解釋清楚。新網絡、輪數、初始採納與現實外推另行確認。
