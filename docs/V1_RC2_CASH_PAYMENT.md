# 社區團購站 v1.0-rc.2 現金付款與取貨

日期：2026-10-13。正式政策：**線上預訂、到店付現、現場取貨**。
本輪只修改本地客人站與獨立管理 worktree，未 push、部署、連接正式 Firebase、建立付費資源或使用正式顧客資料。保留既有未提交修改。

## 實際檔案

客人目錄 `/Users/chenlilun/Documents/buy`；管理目錄 `/Users/chenlilun/.codex/worktrees/commercial-admin/buy`。

| 範圍 | 修改或新增檔案 | 內容 |
| --- | --- | --- |
| 客人 UI | `js/app.js` | 預訂/確認明示現金；成功頁、詳情、查詢卡顯示付款/退款 |
| 店家資訊 | `js/store-config.js`、`js/ui/store-info.js` | 確認現金政策，取貨/取消未確認仍提示 |
| 共用 API | 兩站 `js/services/commerce-api.js` | 沿用 adminUpdateOrder operation，新增管理員報表呼叫 |
| 共用純函式 | `functions/src/payment-core.js`、兩站 `js/services/payment-core.js` | 整數分位找零、文字映射、台灣日期統計，byte 契約防漂移 |
| 可信任端 | `functions/src/payments.js` | 原子收款取貨/全額退款、重送/版本防護、報表 |
| 原交易及投影 | `functions/src/commerce.js`、`domain.js`、`index.js` | 新單現金未付、一般編輯防繞過、摘要白名單、adminCashReport |
| 管理 UI | 管理站 `js/app.js`、`admin.html` | 取貨入口、付款 Badge、詳情收退款、保護原收款、Dashboard、通知說明 |
| 管理交接 | 管理站 `V1_WORKSPACE.md` | rc.2 概要、測試/文件位置、正式 NO-GO |
| 管理收款模組 | 管理站 `js/ui/cash-operations.js`、`css/cash.css` | 應收/交付現金/找零/實收確認、重試、大按鈕與焦點操作 |
| 測試 | `tests/unit/payment.test.js`、`tests/integration/cash.test.js`、`tests/callable/api.test.js`、`tests/browser/rc2-flows.js`、`tests/browser/regression.js`、`tests/browser/rc1-flows.js`、`tests/integration/commerce.test.js`、`scripts/check-contracts.js` | 新現金驗證、原功能回歸、共用契約 |

沒有重建下單/付款系統，不改 Collection 名稱/Rules，不移除 CRUD，兩站仍分離。新運算與收款視窗置於獨立模組，避免 app.js 集中變大。

## 操作流程

1. 客人選數量、填必要姓名/手機，查看單價、總額及到店付現說明，沿用原兩步確認。沒有線上金流、付款憑證或多餘付款選項。
2. 新單 `paymentStatus=未收款`、`paymentMethod=現金`，尚無 paidAmount/paymentAt。成功頁有編號、商品/數量/總額、付款狀態、取貨快照、私密碼保存與查單入口。
3. 原單筆/批次「可取貨」維持，仍未付款。店員從取貨管理找訂單，核對編號、客人、商品與數量/應收。
4. 按「收現並取貨」，輸入客人實際交付的現金，自動找零；不足或未勾實收確認不能送出。
5. 實際收足現金、找零及交貨後，按「確認收款並完成取貨」，可信任端一次更新付款、取貨、摘要、版本與稽核。
6. 已獨立收款的可取貨訂單仍有「確認取貨」，提醒勿再次收款。原人工獨立收款保留，必須方式/實際時間及全額確認，伺服端阻止未付直接取貨。

例：應收 200、交付 500，找零 300；**paidAmount=200**，cashReceived=500，changeAmount=300，後兩者不計入營收。零元商品沿用原價格規則，仍要求明確確認；不開發部分付款或分期。
系統記錄的是授權店員的人工收退款聲明，不能感測實體現金，店家仍需現場核對與退款核准程序。

## 狀態相容

| 訂單 | 儲存付款狀態 | 客人顯示 |
| --- | --- | --- |
| 已下單/可取貨/未取貨 | 未收款 | 未付款 |
| 已取貨 | 已收款 | 已付款 |
| 未付款取消 | 未收款 | 未付款 |
| 已付款取消 | 需退款 | 待退款 |
| 取消後實際退還現金 | 已退款 | 已退款 |
| 舊單缺付款欄位 | 不批次写入，讀取為未記錄 | 未記錄 |

五種原付款枚舉維持，顯示文字不改 DB 值。既有付款方式/時間不批次改成現金。舊單未記錄不推定未付或已付；核對後才明確記錄。若已有付款/退款時間、金額或稽核卻狀態矛盾，整合操作拒絕，避免再次收退。

## 可信任交易與權限

- 沿用 adminUpdateOrder 的 patch，另接受 operation=cashPickup/cashRefund、requestId、expectedVersion 及實際現金確認；不是另一套金流/下單 API。
- 原 Custom Claim/受控 UID 管理授權、正式 App Check 與私密查詢碼驗證保留。匿名/普通身分不能收退款/讀管理報表，任何客戶 SDK 都不能直接寫付款。
- Transaction 重讀訂單及 operation audit；从可信任 price/quantity 計算應收且核對 totalAmount，不信任瀏覽器總額/paidAmount/refundAmount。
- 同筆更新 orders/publicOrders/orderAudit，任何交易/摘要寫入失敗全回滾。收現/退款不寫 products，不再次扣庫存。
- orderAudit ID 由 orderId/requestId 雜湊產生，同管理員與同內容重送回原結果；不同內容/管理員重用 ID 拒絕。不同 ID 同版本的雙管理員只有一人提交。
- 取消/已取貨/已付款訂單不可整合重收。一般編輯不能未付取貨、清除/覆寫原收款、改已付數量、直接標記已退款。
- UI 連點禁用；初次送出後鎖定現金內容，同 ID 重試。回應遺失須重新查單或相同資料重試，不能再次向客人收退現金。
- 查單仍從安全白名單回傳，沒有恢復公開手機/編號查單。publicOrders 仍非客人直接讀取的集合。

## Firestore 欄位

| 文件 | 欄位 | 說明 |
| --- | --- | --- |
| orders | 既有 paymentStatus/paymentMethod/paidAmount/paymentAt/version | 新單未收款現金，收款後可信任應收/時間與版本 |
| orders | paymentBy/paymentAuditId（string） | 收款操作人與稽核，非客人白名單 |
| orders | cashReceived/changeAmount（number） | 現金/找零輔助，不作收入 |
| orders | pickupAt（Timestamp）/pickupBy（string） | 實際交貨時間/管理員，不取代預定 pickupTime |
| orders | refundAmount（number）/refundMethod=現金/refundAt（Timestamp）/refundBy/refundAuditId | 全額實際退回後記錄，保留原付款欄位 |
| orderAudit | kind=payment/refund/order-update、amount/method/eventAt、管理員、版本、前後訂單/付款狀態、stockReservationDelta | 可追蹤異動；整合另含 operation/fingerprint/現金與找零 |
| publicOrders/私密查詢 | paymentMethod/paidAmount/paymentAt/refundMethod/refundAmount/refundAt | 僅安全付款/退款資訊，不含管理員/現金交付/找零/fingerprint/聯絡資料 |

沒有新增集合或資料遷移，也不放寬任何 Rules。工作樹既有 rc.1 尚未提交的 Rules 等修改保持原樣。本輪沒有對正式資料回填或修改。缺失/不合法原收款金額不能從訂單總額推定退款。

## 取消與退款

- 未付款取消：既有版本/庫存規則回補，不產生退款事件。
- 已付款取消：即使編輯器帶回原已收款也轉需退款；不刪除 paidAmount/paymentAt/操作人/原收款 audit。
- 現金退款僅接受「已取消/需退款」、原 paidAmount 完整且無已退款證據；金額只用可信任 paidAmount，全額退回。實際退現才勾確認，同筆記錄時間/管理員/摘要/audit/已退款，並行與重送只有一次。
- 已取消的付款單不直接重開，已付款數量不直接改。完整帳本、部分退款/分期/線上退款未開發。
- 取消仍沿用既有預留量回補，**不代表已領商品已退回或可以重新販售**。已交付商品取消/退款與實物庫存須人工核准核對，不能只因取消就宣稱退款完成或實物回庫。

## Dashboard

| 指標 | 定義 |
| --- | --- |
| 今日新增訂單金額 | 台灣建立日期今日的所有訂單總額，含後續取消；不是實收 |
| 今日實際收現金額 | 現金 payment audit 的實際 eventAt 今日，累計應收金額 |
| 未付款有效訂單金額 | 未收款且已下單/可取貨/未取貨總額，不含取消/未記錄 |
| 已收款待退款金額 | 需退款的實際 paidAmount，不從 totalAmount 推定 |
| 今日已退現金 | 現金 refund audit 實際 eventAt 今日 |
| 今日收現減退款 | 收現 - 退款；不是利潤或完整會計報表 |

adminCashReport 管理授權、唯讀一致性快照；退款不刪除原收現。無金融 audit 的舊單僅用實際存在的 paidAmount/方式/時間 fallback，不雙算、不推定。未記錄/不完整另提示，報表失敗顯示無法取得，不假顯示0。
目前報表讀全 orders 和金融 audit，適合初期小店；資料量/成本須 Staging 量測後再決定日期彙總，不宣稱無限擴充，也不過度開發會計系統。

## Staging 及未決事項

rc.1 project/region/App Check/UID/維護/Rules/授權 guard 保留；prepare-staging.js 自動包含新 js/css。需先在獲授權的獨立 Staging 更新 Functions（adminCashReport/adminUpdateOrder），再發兩站靜態產物；不可只上傳新前端開正式接單。
原 Staging runner 仍可驗下單矩陣，但不能單獨當作 rc.2 收現驗收；需另依測試計畫執行現金/雙人/退款/弱網及真機。舊管理 UI 未付取貨被新服務拒絕是安全收斂，已收款獨立取貨仍相容。

仍需店家決定：客服與核身聯絡方式、地址/營業/取貨時段、取消期限、未取貨、已交付退貨/實物庫存、退款核准人、個資/條款、尖峰量/權限分工/備份責任。商品取貨快照維持，缺失不編造。
現金政策不再是阻礙；其他營運/雲端/真機門檻尚未完成，正式營業仍 **NO-GO**。結果見 V1_RC2_TEST_PLAN.md / V1_GO_NO_GO.md。
