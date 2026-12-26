# 撿紅點 (`pick-red`) 專案交接

## 目標與使用情境
- 撲克牌類家族第三款作品，提供 2～4 人動態座位台灣撿紅點（單機／同機傳玩／線上 P2P 混搭、AI Lv.1–Lv.6、Mental Poker SRA 逐張翻牌庫解密與驗牌、記牌輔助頁 4×13 矩陣、「◎ 評估」、4 套流派預設與完整細項變體、10 題經典殘局、`PICK-RED-RECORD v1` 牌譜匯出／貼上還原、18 語系與 `offline.html`）。

## 使用者已確認的偏好、專案例外及原因
- 階段二授權：使用者確認 `big-two` 母版過關後，直接開工實作 `C:\projects\webApp\pick-red`，完成測試與 6 道品質驗收後執行 `git & gh` 發布至 `peterkuo/pick-red` 與 GitHub Pages，並同步更新公開清單 `webApps`。
- 專案例外：`p2p-net.js` 排除於 `offline.html`（離線單檔僅提供單機／同機／殘局／牌譜／AI，線上房提示使用連網版）；`offline.html` 保留 R042 `moreAppsLink` 單一白名單外連（僅點擊開啟）。

## 檔案分工、資料保存、版本與快取機制
- 共用模組：`qr.js`、`poker-cards.js`、`mental-poker.js`、`p2p-net.js`（頻道前綴 `taione-prd-`）。
- 遊戲核心與 UI：`pickred-core.js`、`pickred-ai.js`、`app.js`、`locales.js`、`style.css`、`index.html`。
- 基礎設施：`version.js`（`v001`）、`sw.js`（獨立快取＋R037 `from=webApps`）、`site.js`（GoatCounter `/pick-red/`）、`download.js`（`Ctrl+S`/`⌘S`）、`versions.js`（按需載入歷史版本）、`offline.html`。
- 資料保存：`localStorage` key `pick-red:state:v1`（`schemaVersion: 1`，`try/catch` 安全包裝，單／多人淨得分分離保存）。

## 單檔離線版產生與驗收、授權和素材來源
- `node tools/offline.mjs` 產生 `offline.html`，內含完整 MIT License 全文、18 語系與純 SVG 牌面，零外部資源。
- 全部素材（SVG 牌面、PNG 圖示 `tools/gen-icons.mjs`、QR 編碼器、加密模組、AI）均為自製零依賴程式碼，採 MIT License（Copyright (c) 2026 TaiOne）。

## 本機預覽、測試、建置及發布指令
```powershell
node tools/prepare-preview.mjs
node tools/preview.mjs
node --test tools/verify.mjs
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/test-crypto-p2p.mjs
node tools/test-mutation.mjs
node tools/calibrate-levels.mjs --deals 80
node tools/test-e2e-edge.mjs
```

## GitHub 儲存庫、分支、Pages 來源、正式網址
- 儲存庫：`peterkuo/pick-red`（公開，分支 `main`，Pages 來源 `main` / `/`）
- 正式網址：`https://peterkuo.github.io/pick-red/`

## 穩定性 QA 審查與千局壓測（2026-12-26）
- 執行七點式靜態邏輯與狀態機審查並新增 `tools/state-test.mjs`（固定 Seed `20261226` 連跑 1,000 局，涵蓋 10% 重複 `reqId` 冪等、10% 舊 `seq` 亂序丟棄、5% 斷線重連 `controllerEpoch` 切換、每 5 步 JSON 往返與資訊隔離、52 張牌張守恆、分數公式守恆、P2P 封裝牌庫佔位符與 `stockCount` 脫敏視角驗證、每 100 局記憶體穩定）。
- 局部修復 7 項問題：
  1. `app.js` / `pickred-core.js`：P2P 房主原在驗證合法前提前呼叫 `flipNextPublicCard()`、`gameState.stock.shift()` 與廣播 `mp_card_key`，改為先預檢合法且未忽略後再推進牌庫解密與套用。
  2. `pickred-core.js`：補齊 `seq`、`controllerEpoch`、`processedReqIds`（最多 64 筆滑動視窗）並將其檢查置於 `phase !== 'playing'` 之前，避免終局瞬間重送封包／過期 AI 噴 `round_ended`。
  3. `app.js`：`scheduleAIIfNeeded()` 二次檢查 `seatTypes[seat] === 'ai'`、`controllerEpoch` 與 `seq`，防止真人重連接手後舊 AI 計時器誤出牌。
  4. `app.js`：補上集中式 `cleanupSession()` / `cleanupTimers()` 並掛載於切換模式、離房、斷線與 `pagehide`；`onPeerJoin` 重連清除該席位 `p2pReconnectTimers` 並遞增 `controllerEpoch`。
  5. `pickred-core.js` / `app.js`：新增單一核心 `sanitizeStateForPlayer(state, viewerSeat)`（清空 `stock: []` 保留 `stockCount`、遮蔽他家手牌、剔除 `initialSnapshot`/`processedReqIds` 等側通道），UI 與 `makeVisibleState` 統一讀 `stockCount ?? stock.length`，客端補上 `seq` 亂序丟棄與 `p2pPendingAction` 防連點鎖，`handleUndo`/`applyUndoStep`/`handleRedo` 維持單調遞增 `seq` 與 `controllerEpoch`。
  6. `app.js`：新增 `roundScoreCommitted` 防止終局後 Undo 再打最後一張重複累加 `soloScores`/`multiScores`。
  7. `p2p-net.js`：`ws.onclose` 清理 `heartbeatTimer`、`dc.onclose` 刪除對應 `conns` 避免阻擋重連、非同步 `_handleSignal` 補 `.catch` 與 `spectator_full` 延遲關連線防護。
- 驗證結果：`node tools/state-test.mjs` → `PASS: [pick-red] 1000 games, 0 errors`；`node tools/offline.mjs` 重建；`node --test tools/verify.mjs` → `16/16 pass`；`stability-lint.mjs` → `0 error(s), 0 warn(s)`；`test-differential.mjs`、`test-properties.mjs`、`test-crypto-p2p.mjs`、`test-mutation.mjs`（12/12 killed，同步更新 `M09` 錨點）全部 PASS。
- [KNOWN_BUGS_CANDIDATE] [終局冪等順序與悔棋 seq 回退] 核心 `applyAction` 先判 `phase === 'ended'` 才驗 `reqId`/`seq`/`controllerEpoch` 會讓終局瞬間的重送封包／過期 AI 噴錯，且房主 Undo 還原舊快照若讓 `seq` 回退會遭客端當舊包丟棄 -> 冪等／亂序／控制權版本檢查必置於終局判斷之前，Undo/Redo 還原舊快照後必覆寫遞增的 `seq` 與 `controllerEpoch`。

## 狀態（v001）
- 全部 6 道品質驗收與千局無頭穩定性壓測 PASS（詳見 `AUDIT_REPORT.md` 與 `tools/state-test.mjs`）。
- 待實機人工驗證：iPhone/Android 實體機安裝／頂端安全區清晰度、跨網路公網 NAT WebRTC 連線。
