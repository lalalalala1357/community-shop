# Community Shop

現金營運版：新增購物車、會員、分批取貨／退款、採購庫存、店員權限、交班、門市與備份工具。操作見 [現金營運說明](docs/CASH_OPERATIONS.md)，交付狀態見 [版本對照](docs/VERSION_ROADMAP.md)。

最新修繕與資料庫調整：[2026-12-26 修繕說明](docs/REPAIRS_20261226.md)。圖片繼續使用 Firestore，未新增 Storage 或其他需綁卡服務。

社區團購平台的客人前台網站，使用 HTML、CSS、Vanilla JavaScript 與 Firebase Firestore。

這個 repository 放客人會使用的頁面：瀏覽商品、查看商品詳情、送出預購、查詢訂單、查看訂單詳細與許願池。

管理後台請放在 `community-shop-admin` repository。

目前功能盤點、資料結構摘要及下一版規劃交接請見 [PROJECT_HANDOFF.md](PROJECT_HANDOFF.md)。

v1.0 本地安全開發的實作／測試狀態見 [docs/V1_IMPLEMENTATION.md](docs/V1_IMPLEMENTATION.md)，驗收與切換流程見 [docs/V1_ROLLOUT.md](docs/V1_ROLLOUT.md)。此候選版尚未部署，`js/commerce-config.js` 預設停用正式敏感服務；不要單獨推上正式網站。

## Included Pages

- `index.html`：首頁、熱門商品、最新商品、即將截止商品、公告
- `products.html`：商品列表、搜尋、分類、排序
- `product.html`：商品詳細與下單
- `order-success.html`：下單成功頁
- `order-search.html`：訂單查詢
- `order-detail.html`：客人訂單詳細
- `wish.html`：許願池
- `wishlist.html`：簡易願望清單頁
- `cart.html`：同批商品購物車與現金預訂
- `account.html`：Email 會員、查詢碼歸戶、收藏與個資申請

## Shared Assets

- `css/styles.css`
- `js/app.js`
- `js/firebase.js`
- `js/firebase-config.js`
- `firestore.rules`

## Firebase Setup

1. 建立 Firebase 專案。
2. 啟用 Firestore Database。
3. 將 Firebase Web App config 放在 `js/firebase-config.js`。
4. 若需要管理商品、訂單與公告，請使用獨立的 `community-shop-admin` 後台 repo。
5. 部署此 repo 到 GitHub Pages 或其他靜態網站服務。

## Firestore Collections

前台沿用既有資料結構，不修改 collection 名稱：

- `products`
- `orders`
- `publicOrders`
- `productImages`
- `productCategories`
- `announcements`
- `wishes`
- `wishlists`

## Notes

- 這個 repo 是 customer-facing 發布版本。
- 不包含 `admin-*.html` 後台入口。
- `js/app.js` 仍保留部分共用 helper，方便和後台 repo 使用同一套資料格式與流程。
## v1.0-rc.1 上線前整合

本地實作與驗收：`docs/V1_RC1_IMPLEMENTATION.md`、`docs/V1_RC1_TEST_REPORT.md`。
發布與阻礙：`docs/V1_RC1_DEPLOYMENT.md`、`docs/V1_RC1_OPEN_ITEMS.md`、`docs/V1_GO_NO_GO.md`。
尚未部署或推送。正式接單開關預設關閉，維護設定缺失也會拒絕新單。不要只把客人端檔案上傳到 GitHub Pages。
