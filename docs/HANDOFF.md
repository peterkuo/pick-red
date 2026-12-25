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

## 狀態（v001 首版發布中）
- 全部 6 道品質驗收 PASS（詳見 `AUDIT_REPORT.md`）。
- 正在執行 `git init`、推送 `peterkuo/pick-red`、啟用 Pages 與同步公開清單 `webApps` 及 Local 清單。
- 待實機人工驗證：iPhone/Android 實體機安裝／頂端安全區清晰度、跨網路公網 NAT WebRTC 連線。
