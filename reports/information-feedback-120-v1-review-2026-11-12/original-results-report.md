# information-feedback-120-results：120 人 v1 第一批探索性運行結果

> 本文件由 DeepWorks 於 2026-11-12 按凍結協議實作並如實記錄。第一批仍只是固定合成
> 任務下的探索性機制比較，不是現實因果驗證；沒有場景通用准入器，也還沒有完整產品
> 閉環。Codex 的獨立複核尚未進行，複核後由其同步 README 與開發日誌。

## 凍結設定（事前確認，未作任何改動）

- 配置：[information-feedback-120-v1.json](../experiments/configs/information-feedback-120-v1.json)
  （原始 SHA256 `6aeda3b913a27d27126ca0a3a4d793c078d24293547f4e7f3655918d786dcd4d`，
  實測精確一致）；`approval_status=CONFIRMED_BY_OWNER`；凍結 commit
  `ad2cad1cf74ff6de09ffde09f515ea2444992ebc`。
- 核心：[information_feedback.py](../src/information_feedback.py) 0.1.1
  （SHA256 `2f907f9a…` 實測一致）；材料
  [venue-hidden-profile-v0.1.md](../data/drafts/venue-hidden-profile-v0.1.md)
  （SHA256 `2ffda5d7…` 實測一致）。九卡向量與凍結值逐張一致。
- 每次運行：**單一 120 人群體、0 個 LLM 參與者**；每人初始三共用卡加一張 P（按數字
  角色順序每連續 20 人同一 P）、初始 K=B=4；10 同步輪、每人每輪 1 則 1 卡、q=0.8、
  β=0 對照 β=1；種子只改投遞／選卡／採納亂數，分配與接觸池所有種子相同。完整資訊
  基準 A=10/B=15/C=4（B 最優），選 A/B/C 損失 5/0/11。

## 執行事實

- 預檢（config 精確 hash、approval_status、全部參數、核心與材料 hash、九卡向量）全部
  通過；完整 unittest **79 個測試通過**（命令與 UTF8 原始 stdout/stderr 存於
  `experiments/information-feedback-120-v1-2026-11-12/79test.*`）。
- 由 wrapper 真實以 subprocess 執行批次驅動器，**子程序實際退出碼 0**（記錄於
  `execution.json`）；批次內 60 項斷言全部通過、退出碼 0。
- **40 次群體運行**（20 種子 × 2 條件）全部函式正常返回：共 **48000 則訊息、
  52800 列個體時點（含 t=0）**、40 份完整 trace（compact sorted JSON、allow_nan=False、
  gzip mtime=0；未壓縮 JSON 與 gzip 各自 SHA256 已記）。每 run 均檢查：人口 120、
  每輪 120 則共 1200、無自收／同輪洩漏、K/B 去重且 B⊆K、票數總 120、每 P 初始 20 人、
  素材一致。每 run 的每輪實際活躍數（發送 120、接收與狀態改變角色數）與 k 統計已存於
  `results.json`。
- 各 run 直接呼叫核心函式，如實記錄 `function_status`；批次元數據只在 top-level 覆
  `technical_probe=False` 並加 `experiment_id/config_sha256/freeze_commit`，未改任何
  機制或狀態（`manifest.json` 已記錄此覆寫）。跑後源碼／材料／config hash 未變。

## 結果（照實保留，20 個配對差全部收錄）

主要摘要 = 每 run 第 1–10 輪 k-Gini 平均；配對差 = β1 − β0：

- 20 個配對差：**19 正、0 零、1 負**；均值 **0.006639**、中位數 0.006542；
  配對百分位 bootstrap（10000 次、分析種子 20261112、分位線性插值）均值 95% 區間
  **[0.004967, 0.008217]**。不主張 p 值；20 個種子只描述這個固定任務與初始化下的
  亂數變動，120 人不當獨立重複。
- 條件均值（20 run 平均）：β0 主要值 0.08793、最終平均 k 6.36、最終平均 b 5.36；
  β1 主要值 0.09457、最終平均 k 6.47、最終平均 b 5.52。
- 群體選擇：兩條件 **20/20 全部選 A**（B 命中率 0），每 run 損失 5，均未命中完整資訊
  最優 B。票數分布、每 run 的最終 k/b、full_k_fraction 等都在 `results.json` 與
  `paired-results.json` 中。

**我只描述數值，不在此作機制結論**：β=1 在此凍結設定下主摘要略高於 β=0，但兩條件都
停在共同資訊方案 A；這與「是否到達最優」是兩回事。失敗、零效應或反向結果都照實保留，
沒有改種子、點數、q 或輪數。

## 邊界與待驗

- 合成機制比較，不是現實渠道證據或人類相信機率；種子區間只量化這個固定任務的亂數
  變動。
- 尚未完成：敏感性（q、β 其他值）、消融、LLM 對照、新場景通用准入器與完整產品閉環；
  既有 E06 閘門仍專用。任何必要程式修正將保存失敗並另開新批次／版本，不覆寫本 v1
  設定與舊結果。
