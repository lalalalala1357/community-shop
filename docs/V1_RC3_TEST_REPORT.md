# rc.3 測試與證據報告

日期：2026-10-13。LOCAL PASS僅本地；STAGING PENDING未部署/測試；DEVICE PENDING未拿到實機；STORE BLOCKED待店家資料。
交易資料全部固定 demo-community-shop，Firestore8088/Auth9098/Functions5008 loopback。Node22.23.3/Java21，單元/語法Node24，Chrome/Playwright台灣時區，阻擋正式Firebase/Functions HTTP。

## 已執行

| 驗證 | 結果/範圍 |
| --- | --- |
| rc.2基準 | 原72項重跑PASS：22單元/42整合/8Callable |
| 最終單元 | 32/32 PASS（新10），約1.70秒 |
| 最終整合 | 43/43 PASS（新1邏輯還原），約27.02秒 |
| 最終Callable | 9/9 PASS（新1共用雲端現金驗收程式），約6.82秒 |
| Browser/尺寸 | 原rc.1+rc.2完整回歸/28尺寸PASS；無正式請求 |
| 語法/共用契約/diff | PASS，前後台Contracts維持一致 |
| Firebase Project盤點 | CLI exit2失敗；UNKNOWN，不是「沒有Staging」或雲端驗收PASS |

合計 **84項（72+12）**，沒有刪除原功能或斷言。Browser/尺寸不灌入84。
新單元：核准/容量/成本防呆、錯Project/Emulator拒絕、15個target和FirebaseCLI parser、Functions lock npm offline dry-run、缺矩陣/失敗/慢/timeout判FAIL、純備份計畫/隔離target、防正式origin/region注入、CLI無輸入拒絕、產物啟用另核准、不部署的隔離artifact與未授權apply拒絕。
新整合：停止人工交易後記憶體snapshot/清空固定demo/重建，核對訂單ID/version/付款/退款audit、查詢碼、同request復原、願望/投票判重、維護缺失/false拒絕、還原後序號不重複。
**此項是邏輯round-trip，不是GCS managed export/import、完整備份格式、災難復原RTO或雲端Secret還原。** 測試沿用同一人工key，真正Secret保管/復原仍PENDING。
新Callable：共用cloud cashAcceptance在真Auth/Functions Emulator傳輸下跑雙管理員競爭、版本、足額、重送、取消/退現、原收現保留、摘要/客人一致與統計。不是App Check雲端簽章驗收。
過程曾修正新增activation fixture缺少admin/js目錄，保留原安全斷言；最終全PASS。

## Staging 待驗清單

所有下列 **STAGING PENDING**；不能用LOCAL PASS或工具完成代替實際結果。

| 編號 | 情境 | 預期與證據 |
| --- | --- | --- |
| C01 | 瀏覽/搜尋/排序/圖片 | 正確結果、圖片完整、無console錯誤 |
| C02 | 單品/兩步預訂/現金提示 | quantity/單價/總額與到店付現明確 |
| C03 | 建單/庫存/ID | orders-summary-request-access一致，唯一ID/0超賣 |
| C04 | 正確/錯誤/撤銷查詢碼 | 只授權白名單，聯絡資料0未授權回傳 |
| C05 | 連點/重送/弱網/commit後丟回應 | 同request原單、stock一次，保留查詢憑證 |
| C06 | 許願/投票/個資 | votes判重、phone/voters/customerName不公開 |
| A01 | 兩個管理員/普通帳號/Auth撤權 | 管理授權成功、普通越權0、不同真UID |
| A02 | 商品CRUD/圖片/stale editor | 既有圖片/日期相容，soldCount不被舊表單覆蓋 |
| A03 | 訂單搜尋/篩選/採購/CSV | 預留/訂單一致，CSV公式中和 |
| A04 | 備貨/批次可取貨 | 只有目標已下單，版本衝突需重讀 |
| A05 | 現金/找零/完成取貨 | 應收200交付500找零300，paidAmount200，原子摘要/audit |
| A06 | 重收/不足/版本/雙人 | 已付/取消/已取不能重收，未付不可交貨，僅一收款 |
| A07 | 取消/退款/雙人退款 | 未付無refund、已付需退款、實退才已退款、原receipt保留 |
| A08 | Dashboard/audit | 實收按付款日、gross保留、未付/待退/已退分開 |
| A09 | 願望採納/開團/公告 | 原CRUD/願望商品關聯保留 |
| S01 | App Check合法/缺失/錯誤 | 合法正向成功，commerceStatus缺失/錯誤拒絕 |
| S02 | Rules/旧Auth session/listener | 10分鐘傳播核對；原始訂單寫拒絕且公開商品成功 |
| S03 | 維護/cached頁面/在途 | hard-stop後0新commit；原request恢復、其他admin受控可用 |
| S04 | 1/5/10/20/50各3輪起 | 100%成功，thresholds由店家核准，唯一ID/庫存/金額零錯誤 |
| S05 | 冷/暖/至少兩實際執行個體 | 日誌region/runtime/instance證據，不靠Emulator猜測 |
| S06 | 讀寫/成本/錯誤/AppCheck metrics | 實際Monitoring/Billing資料，null欄位補齊 |
| R01 | 完成export/獨立target import | ID/查詢碼/收退款/aux資料/庫存/維護驗證 |
| R02 | Functions故障/部分部署/安全回復 | 關接單、安全Rules保留、原在途無重複/遺失 |

Runner準備好但**未執行雲端**。目前沒有可填的Cloud P50/P95/P99、成功率、timeout、讀寫或費用，全部PENDING。少量樣本不代表99.9% SLA。

## 真機記錄表

每一列須填型号/OS/browser版本、日期、操作者、證據、PASS/FAIL/問題ID；目前全部DEVICE PENDING。

| 裝置 | 型號/版本 | 表單/鍵盤 | 按鈕/Modal | 導覽/圖片 | 預訂/復原 | 收現/找零/取貨/退款 | 結果 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| iPhone Safari | 待填 | 待驗 | 待驗 | 待驗 | 待驗 | 待驗 | PENDING |
| Android Chrome | 待填 | 待驗 | 待驗 | 待驗 | 待驗 | 待驗 | PENDING |
| iPad Safari | 待填 | 待驗 | 待驗 | 待驗 | 待驗 | 待驗 | PENDING |
| 桌面 Chrome | 待填 | 待驗 | 待驗 | 待驗 | 待驗 | 待驗 | PENDING |
| macOS Safari | 待填 | 待驗 | 待驗 | 待驗 | 待驗 | 待驗 | PENDING |

檢查實體鍵盤/虛擬鍵盤、旋轉、焦點、safe-area、圖片滑動、商品三按鈕遮擋、收現按鈕至少48px、弱網/背景/飛航恢復、不因重試再收現。Chromium headless不是桌面Chrome人工完整驗收，更不是Safari真機。

## 重跑與未做

沿用npm test/check/test:integration/test:callable及帶ADMIN_WORKSPACE的test:browser/check-contracts；Emulator套件依序跑，Node22與Java21 PATH按rc.2文件。全部會自行收尾，不能替換正式Project。
本輪未跑雲端deploy/壓測/備份/真機，也未推GitHub/修改正式資料。應用Functions/Rules未變，本地成功不能解除正式NO-GO。

## 前置條件確認輪（2026-10-13）

本輪只修改文件，不改商業程式、Rules、UI或既有測試。本地重新執行npm test：32/32 PASS（1.63秒測試時長）；npm run check與前後台check-contracts PASS。staging-inventory未帶--read-cloud，結果cloudChecked=false、Staging UNKNOWN。
本地已讀套件版本/CLI實作/登入metadata：專案CLI15.33.0、全域14.19.1，Node相容，1組登入快取；access token過期但refresh token存在，不能證明雲端登入失效。沒有ADC/gcloud/已填Staging設定或舊失敗詳細日誌。
未執行專案清單雲端查詢、權杖刷新、重新登入、IAM/付費/資源建立、deploy、雲端資料測試或真機。本輪沒有重跑43整合/9Callable/Browser/28尺寸；上方84項與畫面結果保留為rc.3歷史基準，不當成本輪新證據。詳見V1_RC3_PREREQUISITES。
