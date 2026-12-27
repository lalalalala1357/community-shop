# rc.1 待辦與正式開店阻礙

日期：2026-10-13，rc.2 同步。店名「社區團購站」與線上預訂/到店現金已確認，其他不得以示範資料對外營業。

## 店家設定矩陣

| 必要資料 | 現有設定/落點 | 影響 | 狀態 |
| --- | --- | --- | --- |
| 店名 | `storeConfig.name` | 品牌/店家頁/通知 | 已確認 |
| 客服電話、LINE/其他 | `contactLabel/contactUrl`；需確認多個管道是否新增欄位 | 查單核身、取消、逾時聯絡、店家頁 | BLOCKED |
| 營業時間 | `openingHours` | 門市/客服資訊 | BLOCKED |
| 取貨地址 | `pickupLocation` + 每個商品 pickupLocation | 顧客到店、訂單快照；不可只改全站就假設舊單同步 | BLOCKED |
| 取貨時段 | `pickupPolicy` + 每商品 pickupTime | 現場取貨/提醒/未取貨判定 | BLOCKED |
| 付款方式、收款時間 | `paymentPolicy`；rc.2 現金收取/找零/完成取貨 | 線上預訂、取貨時付現；無線上支付 | 已確認；本地PASS，雲端/真機PENDING |
| 退款/已交付處理 | rc.2 全額現金退款/稽核 | 核准/期限、实物退貨及庫存核對；不自動宣告退款 | BLOCKED：政策未提供 |
| 修改/取消期限 | `changeAndCancellationPolicy` | 店家人工受理與庫存回補；目前不自動拒絕超過店家期限 | BLOCKED |
| 未取貨處理 | `pickupPolicy` 或確認後新增專用欄位 | 保留/通知/退款，不可擅自取消 | BLOCKED |
| 隱私告知 | `privacyNotice` | 聯絡資料用途、保存期限、刪除申請、負責窗口 | BLOCKED |
| 購物條款 | 尚未獨立欄位；可待核准後增加 | 交易確認、食品/特殊商品條件、政策版本保存 | BLOCKED |
| 商品類型 | 營運規格，非 `faqs` 代替 | 食品保存/交付/商品法規等需店家另核對 | BLOCKED |
| 每日/尖峰訂單量 | 驗收容量規格 | 9999 日上限、IP 共用網路 60/min、排隊與 Functions 成本 | BLOCKED |
| 管理員數量/UID | 私人 `adminUsers` 或 claims，非 storeConfig | 授權/撤銷/多人版本衝突與核身程序 | BLOCKED |

FAQ 可由確認過的 `faqs` 補充，不當成不存在政策的替代品。法律內容應由店家確認或尋求專業審閱，本次沒有編造法律條款。

## 雲端與授權

| 項目 | 需要誰提供/核准 | 目前狀態 |
| --- | --- | --- |
| Staging project/Blaze/budget | 店家核准獨立測試環境與費用，再由管理者建立 | BLOCKED，尚未建立 |
| 正式 DB location/現有 Rules/Indexes | Firebase 管理者唯讀核對與匯出 | BLOCKED，未取得 |
| COMMERCE_REGION | 根據實際 DB region/使用者位置決定，同步前後台 | BLOCKED |
| App Check | 兩站域名、合法 reCAPTCHA v3 public key、provider secret 在 Console 設定 | BLOCKED |
| WISH_HASH_KEY | Secret Manager、最小權限、穩定金鑰與保管/復原責任人 | BLOCKED |
| Admin UID/IAM | 測試與正式分開、非 owner 共用帳號、撤銷驗證 | BLOCKED |
| 備份/還原 | 核准儲存成本、加密/權限與隔離還原演練 | BLOCKED |
| 發布/推送 | 店家明確授權、維護窗口、前後台 commit/版本識別 | BLOCKED，沒有執行 |

OTP/簡訊、線上支付、Storage 遷移及完整退款帳本不會偷偷啟用；需要另外決定服務/费用/範圍。沒有 OTP 時必須明確教店家私密碼核身發放，不可恢復公開手機查單。

## 真機人工驗收

對 iPhone Safari、Android Chrome、iPad Safari、桌面 Chrome/Safari，分別記錄：型號、OS/browser 版本、日期、操作者、每項 PASS/FAIL、截圖與問題 ID。

1. 首頁/列表搜尋分類排序、圖片完整載入與分享；導覽不橫向溢出。
2. 預訂 Modal、鍵盤開啟後姓名/電話/數量/確認/關閉可點；頁面能捲到全部欄位；底部三按鈕不被推薦卡遮蓋。
3. 兩步下單、連點、背景切換、弱網、飛航後復原；不能因重試新增另一單。
4. 正確/錯誤私密碼、網址 fragment 移除、本機保存與 Safari 私密模式保存失敗的提示。
5. 維護中舊分頁直接送單拒絕、查既有單正常；恢复后刷新可接單。
6. 後台登入/登出、一般帳號拒絕、圖片上傳/既有圖片、商品日期/庫存/上下架。
7. 訂單搜尋排序、數量/取消/收款/批次可取貨/核對取貨、摘要修復、CSV與採購清單。
8. 公告、許願 +1/採納/轉商品及回覆既有顯示；核身重新發碼後舊碼失效。

目前以上設備均未真機驗收；Chromium 尺寸測試不能替代。Staging 成功後也要維持正式 NO-GO，直到必要政策、授權與真機結果補齊。
