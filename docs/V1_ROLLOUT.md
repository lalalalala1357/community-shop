# v1.0 驗收與安全切換

2026-10-13 rc.3：最新順序/工具參數/防呆見 `V1_RC3_RELEASE.md`、`V1_RC3_STAGING.md`。Staging產物預設交易關閉，部署/啟用需分別核准；以下保留歷史紀錄，不作當前自動部署或接單授權。

> 2026-10-13：rc.1 已加入可信任端維護開關。後續操作請以 `V1_RC1_DEPLOYMENT.md` 為準；本文件是上一階段紀錄，不能只發布維護 HTML 就視為停單完成。

目前沒有授權正式部署。以下是供審閱的流程，不是已執行紀錄。

## 本地驗證

使用 Node.js 22 與 Java 21。安裝依賴後：

```sh
npm test
npm run check
npm run test:integration
npm run test:callable
ADMIN_WORKSPACE=/path/to/isolated/admin npm run test:browser
ADMIN_WORKSPACE=/path/to/isolated/admin node scripts/check-contracts.js
```

所有 Emulator 指令固定使用 `demo-community-shop`，FireStore 8088、Auth 9098、Functions 5008，皆綁定 `127.0.0.1`。不要把它們換成正式 project ID。
瀏覽器測試自建暫時靜態 server、使用隔離 Chrome profile，完成後關閉。若沒有 Chrome，可先安裝 Playwright Chromium。畫面截圖在 git-ignored `test-results/`。

手動 Emulator 預覽要在既有本地靜態 server 的網址加 `?emulator=1`，例如 `product.html?id=測試商品ID&emulator=1`。僅 loopback host 接受此參數，GitHub Pages 不會因 URL 參數切到 Emulator。

可重跑的摘要／願望投影回填 runner 只允許 Emulator：

```sh
FIRESTORE_EMULATOR_HOST=127.0.0.1:8088 node scripts/backfill-emulator.js
FIRESTORE_EMULATOR_HOST=127.0.0.1:8088 node scripts/backfill-emulator.js --apply-emulator
```

第一個指令僅 dry-run，第二個只回填 demo 的投影，不改原始訂單／許願。正式遷移 runner 尚未提供，避免誤操作正式資料。

## 部署前需完成

- 確認正式管理員 UID，並由可信任管理環境設 `admin` claim 或 `adminUsers/{uid}.enabled=true`。不能讓網站訪客自行寫名單。
- 核對 billing／Functions region／Firebase App Check domain 和 key、Secret Manager 的 `WISH_HASH_KEY`。不要建立或提交服務帳號 JSON。
- 前後台使用同一 `commerce-config.js`、`firebase.js` 與 `js/services/` 契約；管理端在獨立 repo 發布。
- 完整填寫 `store-config.js` 中實際客服與政策資訊。空值不會以假的資料發布。
- staging 專案載入去識別化／人工建立的 fixture；執行測試、真機操作及併發／失敗復原驗收。
- 匯出並核對正式資料備份、既有訂單 ID 與庫存，不在正式庫建立測試訂單。
- 核對商店的個資告知與核身操作；OTP 未啟用時安排舊訂單查詢碼的發放流程。

## 建議切換順序

1. 先取得正式操作授權與約定維護時段；禁止舊前後台在切換期間繼續寫訂單。
2. 先設定授權管理員、App Check 與 Secret；在 staging 驗證新 Functions。新 Functions 部署完成不代表舊公開 Rules 已安全。
3. 發布維護狀態，停止接單，確認舊的在途寫入結束。核對當天計數及庫存。
4. 在維護狀態下切換安全 Rules、新後台與新客人前台；兩邊的 `commerceConfig` 及 region／App Check 設定必須一致。
5. 以唯讀方式驗證正式讀取與管理員授權；使用 staging 重新做交易驗收，不拿正式客人資料建立測試訂單。
6. 安排必要的公開投影回填。客人查單直接讀取可信任端的 `orders`，因此不依賴舊摘要完全回填。
7. 解除維護、恢復接單，觀察錯誤與摘要一致性。

不要只先部署新 Rules、卻仍讓舊版網頁直接建立訂單；也不要先開新 Functions 接單，卻保留匿名可寫訂單的舊 Rules。
若要求完全不中斷的切換，需要另做經測試的雙版本相容期方案。本候選版採維護時段切換。

## 回復原則

前端可回復到安全維護畫面，Functions 可保留上一個已驗證的安全版本。不要為了讓舊匿名下單恢復，直接把 Rules 放回公開讀寫。
保留所有既有 ID 及新增的輔助資料，不清空 `orderRequests`／`orderAccess`，避免重試或查詢失去一致性。
