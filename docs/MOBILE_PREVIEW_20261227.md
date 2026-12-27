# 手機私人測試入口

2026-12-27：依店主要求提供手機測試；本機功能已完成，不等於正式營業部署。

## 狀態

- HTTPS 私人入口已建立，未帶私人存取碼時只會看到存取頁；API、商品程式與測試帳密均受閘道保護。
- 本機與外部 HTTPS 已驗證：購物車送出、訂單查詢、測試店主登入、現金交貨與 360 / 390 / 820 / 1365 畫面寬度。
- 已確認外部 HTTPS 的公開入口與本機閘道內容相同。
- 使用者已明確同意，僅將本次預覽碼與示範帳密送往 本次指定的私人測試入口。外部 HTTPS 已實際驗證：私人入口、購物車下單、後台登入與現金交貨全部通過；未連線正式 Firebase。
- 正式 Firebase 計費狀態唯讀查詢為 `billingEnabled: false`。尚未啟用正式 Functions、App Check 或新計費服務，原 GitHub Pages 網站未被覆蓋。

## 隔離方式

測試使用專用 `demo-community-shop-mobile`，不與原本的測試 `demo-community-shop` 或正式 `community-group-buy-6d7ef` 共用資料。

Auth、Firestore、Functions 僅監聽電腦回送位址；外部只連到有存取碼與 HttpOnly / Secure / SameSite Cookie 的私人閘道。閘道不提供模擬器管理 API、環境檔或原始專案目錄。入口檢查到期、來源及資料庫 namespace，並限制函式名稱與請求大小。

本輪產生的帳密只供示範店主使用，與正式 Firebase / GitHub 登入無關。測試介面每頁標示「私人手機測試，非正式訂單」，不可填入真實個資，也不會出貨。

私人狀態及帳密保存在 git-ignored 的 `test-results/mobile-preview-20261227/private-state.json`，權限為 0600。不得提交、公開這個檔案或私人連結。

## 使用限制

這是臨時手機測試入口，電腦與三個測試程序須保持開啟，私人存取碼有效 24 小時。電腦睡眠、關機、停止程序或隧道中斷後，連結可能無法使用。正式對外營業需另完成部署前提與真實店家資訊。

可在主專案檢查狀態及停止此測試：

```sh
node scripts/mobile-preview/mobile-preview.mjs status
node scripts/mobile-preview/mobile-preview.mjs stop
```

檢查狀態不會輸出私人碼。測試檔案與程序均位於本次專用目錄，不更改正式網站的 Firebase 設定、圖片存放或資料庫規則。
