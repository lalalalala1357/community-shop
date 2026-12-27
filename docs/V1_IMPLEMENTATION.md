# 社區團購站 v1.0 隔離開發紀錄

最新現金營運流程已於 rc.2 完成，見 `V1_RC2_CASH_PAYMENT.md`、`V1_RC2_TEST_PLAN.md`。以下保留初版歷史紀錄；當時「未限定付款方式、尚無退款操作」不代表目前 rc.2 實作。

工作日期：2026-10-10 至 2026-10-11。
本次有實際程式修改，所有測試資料僅寫入 `demo-community-shop` Emulator。
沒有部署網站、Rules、Functions，沒有推送 GitHub，也沒有讀寫正式客人的 Firebase 文件。

## 實際核對基準

- 客人工作目錄：`/Users/chenlilun/Documents/buy`，`customer-site`，原 HEAD `a5afc53`。
- 讀取客人遠端後，`customer/main` 為 `9202119`；保留本地多出的兩個 commit。
- 管理遠端 `origin/main` 為 `f20265b`。
- 管理後台以該版本建立獨立 worktree：`/Users/chenlilun/.codex/worktrees/commercial-admin/buy`。
- 保留原本未提交的 `README.md` 與 `PROJECT_HANDOFF.md`；未重設或覆蓋使用者改動。
- 本地與後台遠端 Rules 均以登入身分當管理權限；正式 Console 的 Rules 與管理員名單沒有核對。

最新後台已具備：商品 CRUD、延長／複製開團、訂單篩選／批次可取貨／CSV／採購清單、取貨確認、通知文案複製、公告管理、許願採納／取消採納、開團草稿的 `sourceWishId` 及商品儲存後的願望關聯。
不能再依較早的交接文件認定這些功能不存在。
管理員回覆欄位能讀取，但本次核對的後台尚未找到完整回覆編輯介面；公告排程仍是停用的預留 UI。

## 工作包及檔案

| 工作包 | 實作與影響 | 核心檔案 |
| --- | --- | --- |
| P0-01 管理授權 | `admin` Custom Claim 或受控 `adminUsers/{uid}.enabled`；一般登入不可管理。前端也檢查 Callable 授權。 | `firestore.rules`、`functions/src/commerce.js`、前後台 `js/services/commerce-api.js` |
| P0-02 安全下單 | Callable 可信任端重新讀商品、驗證價格／數量／日期／庫存，原子建立訂單、摘要與預留量；App Check、IP／手機頻率限制及 idempotency。 | `functions/src/index.js`、`commerce.js`、`domain.js`、`js/services/order-client.js` |
| P0-03 流水號 | 台灣日期 + 四位流水號，transaction 計數、舊 ID 掃描初始化、9999 上限、不覆蓋既有 ID。 | `orderCounters`、`orderRequests` 與 `commerce.js` |
| P0-04 私密查詢 | 新訂單 256-bit 查詢碼，伺服器只存雜湊；客人查自己的已保存訂單或輸入查詢碼。舊單可由授權管理員核對身分後發碼。 | `orderAccess`、`order-client.js`、`order-search.html`、後台訂單詳細 |
| P0-05 許願隱私 | 原始 `wishes` 僅管理员可讀；公開 API／投影使用欄位白名單。新投票採私密 HMAC 摘要，舊票数／手機紀錄保留且兼容。簡易許願改由 Callable 建立。 | `publicWishes`、`wishVotes`、`commerce.js`、前台許願及 wishlist |
| P0-06 同步 | 數量、取消、取貨狀態經版本檢查與 transaction，同時更新商品／訂單／摘要；取消不重複回補，新增異動紀錄與摘要修復 API／按鈕。 | `adminUpdateOrder`、`orderAudit`、前後台訂單操作 |
| P0-07 人工收款 | 付款狀態與取貨狀態分開；付款時間／方式及收款金額快照可記錄；已付款訂單單獨取消會改需退款。Dashboard 區分今日訂單金額與目前已收款訂單的收款紀錄。 | 後台 `orderForm`、`admin.html`、`commerce.js` |
| P0-08 店家資訊 | 確認店名「社區團購站」。集中設定、店家資訊頁、全站入口及預訂／成功頁政策說明。其他資料留空，未編造聯絡方式或政策。 | `js/store-config.js`、`js/ui/store-info.js`、`store.html` |
| P0-09 測試 | 單元、Rules／交易、真實 Callable／Auth Emulator、前後台 Playwright 回歸。固定 demo 專案與 loopback，阻擋正式 Firebase 請求。 | `tests/`、`firebase.json`、`package.json` |
| P0-10 漸進模組化 | 新交易、資料驗證、查詢憑證、服務呼叫及店家 UI 獨立模組；取代相關直接寫入，保留原本商品與營運介面。 | `functions/src/`、`js/services/`、`js/ui/` |

## 向下相容資料契約

保留 `products`、`orders`、`publicOrders`、`productImages`、`productCategories`、`announcements`、`wishes`、`wishlists` 名稱及舊 ID。原始資料不清空、不批次重寫。

- 新訂單仍有原本商品、客人、數量、價格、金額、狀態、取貨及時間欄位。
- 新增 `orders.version`、`paymentStatus`、確認收款時的 `paidAmount`；舊資料版本視為 0，付款狀態視為「未記錄」。
- `paymentMethod`、`paymentAt` 依實際人工收款填寫，沒有指定必須現金。已收款訂單變更數量需先更正付款狀態，避免改動原收款金額。此處是整筆人工收款，還沒有部分付款、退款金額／時間與完整對帳帳本。
- `publicOrders` 保留為相容摘要，但客人不可直接讀；新摘要不保存 `phoneHash` 或其他聯絡資料。
- 客人查詢由 `orders` 重新組成白名單內容，不依赖摘要是否已回填；取消／數量／取貨更新與摘要同一交易。
- 舊商品日期字串／Timestamp、限量／不限量和圖片讀取保持原本兼容。
- 舊願望及 `votes`、`voters` 保留；新投票不再把手機加入公开可讀陣列。管理員仍可讀原許願聯絡資料。
- 許願採納／開團與回覆兼容欄位維持。

新增輔助 collections：

| 名稱 | 用途 | 客戶端權限 |
| --- | --- | --- |
| `adminUsers` | 由可信任環境配置管理員 UID 名單 | 禁止讀寫 |
| `orderCounters` | 每日流水號 | 禁止讀寫 |
| `orderRequests` | 請求指紋、查詢碼雜湊與既有訂單 ID | 禁止讀寫 |
| `orderAccess` | 查詢憑證雜湊與授權發碼紀錄 | 禁止讀寫 |
| `commerceRateLimits` | 頻率計數與到期時間 | 禁止讀寫 |
| `wishVotes` | 私密投票摘要 | 禁止讀寫 |
| `publicWishes` | 只含展示欄位的公開投影 | 只讀上架資料 |
| `orderAudit` | 管理員訂單異動版本／欄位紀錄 | 管理員只讀 |

`commerceRateLimits.expiresAt` 可設定 TTL；本次未對正式環境設定。`orderRequests` 不以 TTL 刪除，避免舊請求重試變成第二張訂單。

## 查詢與重試的行為

- 新下單前先保存隨機 request ID 與查詢碼；保存失敗就不送出，避免建立客人無法查詢的訂單。
- 相同請求重試回傳同一訂單。網路／逾時／內部錯誤保留待確認請求；明確輸入、庫存或權限拒絕才清除。
- 未確認請求不可換一套內容送第二張；頁面能確認上次送出結果。
- 查詢碼放在 URL fragment，讀取後從網址移除；確認有效後才保存，不會以錯碼覆蓋既有正確憑證。
- 本機查詢碼是 bearer credential，須妥善保管，不能公開分享；尚待增加明確的清除本機紀錄 UI。
- 跨裝置舊訂單不再只憑電話／編號放行。管理員可核對身分後產生新碼，新碼會撤銷舊碼。
- `ordersByVerifiedPhone` 只接受 Firebase 簽發且來源為 Phone Auth 的手機身分。客人傳 `verified: true` 不會被採信。
- 前端 OTP 是可接真實 provider 的介面；尚未設定簡訊服務，預設關閉，沒有假 OTP。

## 測試狀態

已通過 10 項單元測試、18 項 Rules／交易整合測試及 3 項真實 Callable／Auth 測試，共 31 項。最後整合輪使用 Node.js 22、Java 21；另對舊資料 ID 與 Callable 做聚焦回歸。
交易測試包含 50 筆同時下單、同請求 10 次競爭重試、限量競爭、版本衝突、取消及摘要一致性。
50 筆測試在 Emulator 約 105 至 134 秒完成；不能據此保證正式環境效能，仍須 staging 壓力測試。Functions timeout 為 180 秒，客戶端 60 秒逾時保留原請求以供確認／重試；不能把交易正確性測試當成延遲或吞吐量驗收。

已通過瀏覽器回歸：實際兩步預訂、查詢碼查單、後台登入／修改／取消、許願採納及 24 個頁面／尺寸檢查。送出成功但回應遺失（且商品售完）的原單復原，也已通過，未建立重複訂單。
另以人工建立的舊資料注入字串，驗證後台許願圖片／描述與取貨卡片沒有產生事件屬性或執行程式。訂單、許願與商品識別碼從文件 ID 取得，避免被資料欄位冒充。
iPhone／Android／iPad 指相應尺寸的 Chromium 排版檢查，不等於真機 Safari／Chrome 已驗收。

## 正式上線阻礙

1. 管理員 UID／Custom Claim 尚未確認與設定；安全規則預設拒絕未授權帳號。
2. Functions 尚未部署；需要確認 Firebase billing、區域、權限與成本。目標 Node.js 22，region 暫定 `asia-east1`，需與資料庫位置核對。
3. Firebase App Check 與網站 domain／reCAPTCHA key 尚未設定。正式 Callable 強制 App Check；Emulator 才略過。
4. `WISH_HASH_KEY` 需在 Secret Manager 設定穩定的隨機私密金鑰，不能提交 Git，不能任意輪替造成投票判重失效。自填手機仍不是身分驗證，不能宣稱一人一票；目前以標準化手機判重、App Check 和頻率限制降低濫用。
5. OTP／簡訊尚未設定、尚未取得付費服務決策；先以查詢碼與管理員核身過渡。
6. 客服、營業時間、取貨資訊及付款／取消／隱私政策仍待店家提供；只有店名已確認。
7. 正式 Rules、舊資料實際型別、索引、舊訂單數量與完整後台真機流程尚待核對。
8. 圖片仍沿用 Firestore Data URL；本次未改 Storage 或搬移正式圖片。

前後台 `commerceConfig.enabled` 保持 `false`。本地只有 loopback 網址加 `?emulator=1` 才啟用 demo API；一般網址會清楚提示敏感服務未啟用，不退回舊的公開查詢或不安全寫入。
因此，這是一份可隔離驗收的 v1.0 候選版，尚不能直接把目前檔案推上正式站當作完成營業版本。

## 官方依據

- [Callable Functions](https://firebase.google.com/docs/functions/callable)
- [App Check enforcement](https://firebase.google.com/docs/app-check/cloud-functions)
- [Firestore transactions](https://firebase.google.com/docs/firestore/manage-data/transactions)
- [Emulator installation](https://firebase.google.com/docs/emulator-suite/install_and_configure)
