# Pick Red (`pick-red`) 專案規範

本專案為**撲克牌類家族第三款作品（承繼 `big-two` 母版 v002 架構）**，遵循：
- [webapp-kit 共用規範](../webapp-kit/AGENTS.md)
- [撲克牌類遊戲共通規範](../webapp-kit/docs/POKER-GAME-SPEC.md)
- [撲克牌類共享知識庫](../webapp-kit/docs/KNOWLEDGE-POKER.md)

## 專案定位與專屬設定
- 專案路徑：`C:\projects\webApp\pick-red`（獨立 Git 儲存庫，預設分支 `main`）
- 公開網址：`https://peterkuo.github.io/pick-red/`
- 定位：純休閒免費娛樂（零真錢、零儲值、零賭博導流），純虛擬計分。
- 視覺與裝置：桌機 `1280×800` 單頁雙欄（右欄 `記牌 / 紀錄 / 評估` 分頁）；手機 `390×844` 滿版牌桌搭底部 4 輕分頁（`牌桌 / 記牌 / 紀錄 / 評估`），切頁保留選牌、0px 水平溢出；純 SVG 零外部圖片/CDN。
- 沿用共用模組：`qr.js`、`poker-cards.js`、`mental-poker.js`（Mode B `flipNextPublicCard()` 逐張解密翻牌庫）、`p2p-net.js`（前綴 `taione-prd-`，排除於 `offline.html`）。
- 專案例外：`offline.html` 保留 R042 `moreAppsLink`（`https://peterkuo.github.io/webApps/`），僅於使用者主動點擊另開分頁時連線；`p2p-net.js` 僅於連網版載入，離線單檔停用線上房並提示需使用連網版。

## 常用指令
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
node ../webapp-kit/tools/publish-app.mjs pick-red --publish
```
