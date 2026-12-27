# 社區團購站 v1.0-rc.3 Go / No-Go

評估日期：2026-10-13。PASS必須限定證據範圍；PENDING=未驗證，BLOCKED=必要條件缺失，FAIL=有未解決驗收失敗。

## 判定表

| 項目 | 本地證據 | 正式狀態/門檻 |
| --- | --- | --- |
| 管理員安全 | PASS：claims/受控UID、一般帳號拒絕、Callable/Auth與Rules | BLOCKED：正式UID/IAM/撤權未核對；非管理權限越權0件 |
| 匿名下單安全 | PASS：直接orders/summary写入禁止；伺服端價格/庫存 | PENDING：正式新Rules未核對/部署；舊客戶直接寫入拒絕100% |
| 訂單一致性 | PASS：50并行、同ID競爭、取消/修改/版本/摘要 | PENDING：真實staging多實例；重複ID/重複庫存/超賣/錯金額0件 |
| 現金收款/取貨/退款 | PASS：可信任原子交易、版本/重送/雙管理員、足額/找零、編輯防繞過、退款稽核/統計 | PENDING：Staging/真機、現場核對/交付/退款核准；重複收退/錯額/部分提交0件 |
| 私人資料 | PASS：私密碼/撤銷、HMAC/白名單、角色私人資料拒絕 | BLOCKED：正式資料權限与個資政策未核對；未授權個資回傳0欄位 |
| Rules切換 | PASS：local角色測試、匿名REST探測 | PENDING：雲端傳播/旧session/listener；10分鐘持續拒絕+商品正向成功，不只CLI成功 |
| 維護模式 | PASS：default-closed/transaction重讀/查單復原/admin可用/UI | PENDING：staging舊分頁/inflight切換演練；維護期間新單提交0張、既有庫存無未授權異動 |
| Functions | PASS：Node22/第2代Emulator、timeout/資源明確 | BLOCKED：DB region/COMMERCE_REGION/billing/IAM；build/健康/管理授權全成功 |
| App Check | PASS：程式強制設定与未配置gate | BLOCKED：正式key/provider/domain，真實有效成功/缺失或無效拒絕，不能拿Emulator豁免作證 |
| Secret Manager | PASS：前端不含金鑰、secret綁定 | BLOCKED：穩定WISH_HASH_KEY、最小權限/保管復原未完成；重啟後投票判重不漂移 |
| 效能 | PASS：單process本地矩陣，最慢1.15s/0重試 | PENDING：Staging暖/冷/多實例數據，店家尖峰量未確認 |
| Staging | PASS：隔離範本/核准guard/關閉產物/部署dry-run/Functions lock/現金及矩陣runner準備 | BLOCKED：Project inventory UNKNOWN（CLI查詢失敗）、未部署/未核准費用；Staging測試PENDING |
| 真機 | PASS：Chromium24頁面+4收款Modal尺寸、操作/hit-test | PENDING：5種實機/引擎操作、鍵盤/弱網/Modal/遮擋0重大缺陷 |
| 備份還原 | LOCAL PASS：demo邏輯snapshot/restore，ID/憑證/收退款/願望/序號/維護；只列雲端plan | BLOCKED：GCS export/import/獨立restore/Secret/Rules/Auth備份/責任人未驗證，不能當雲端PASS |
| 店家政策 | 店名/線上預訂到店付現PASS，其餘無PASS | BLOCKED：客服/地址/時段/取消/未取/已交付退貨/退款核准/個資/條款缺失 |
| 發布回復 | 本地故障子情境PASS，操作手冊完成 | PENDING：Staging10情境實演、兩站提交版本/監測与签核；維護與安全Rules不回退 |
| 正式授權 | 沒有正式雲端部署/資料操作；先前僅專案metadata清單失敗嘗試 | BLOCKED：不得推送/部署/開正式接單，直到使用者明確核准 |

## 建議可量測門檻（需店家核准）

1. 正確性/安全不妥協：測試及Staging所有情境0超賣、0重複單、0錯額、0個資越權。缺陷不得以延長timeout/開Rules通過。
2. 先以1/5/10/20/50并行各3輪，暖/冷与至少2個實際雲端執行個體，P95≤5s、P99≤10s、所有測試成功請求≤60s、非預期失敗0。這是初期團購體驗目標，**店家需提供真正尖峰量再確認**，不是99.9% SLA統計證明。
3. 回應遺失：等待原函式完成後，同request+憑證可在10s內resolve原單，重試仍唯一；若服務正在執行先顯示待確認，不保證未commit也10s可找到。
4. 維護：既有inflight按既定規則完成或整筆拒絕，hard-stop确认後0新訂單；cached直接寫拒絕；false切換後重讀API可見，UI60s內刷新不當安全邊界。
5. 每日容量：目前4位序號上限9999；店家估量須低於硬上限並預留尖峰空間。共用IP60/min與排隊100也須實際店務網路驗收，超出要另設計，不自行放寬濫用限制。
6. 暫定5分鐘窗5xx/timeout超過1%或任何一致性/授權異常即人工停單與事件處理；通知2分鐘內有人接手、維護控制5分鐘內可執行。短樣本/低流量須用絕對件數輔助，值班人力與門檻由店家确认。
7. 備份暫定RPO≤24h、RTO≤4h，需要根據可接受損失與成本重新核准；必須隔離還原演練而非只備份成功。不得盲蓋新增訂單。

## 結論

前置條件確認補充（2026-10-13）：本輪32單元/語法/前後台契約PASS，只改文件；未重新查雲端清單/登入/刷新權杖/建立/付費/部署/測試正式資料。CLI版本已確認，登入快取不等於有效認證；根因及Staging存在性仍UNKNOWN。無真實Staging ID、已確認ADC與費用/IAM核准（本機無gcloud，可改用經核准的Console/CloudShell），projectWish trigger資源設定待核准。逐項授權、成本限制及最小下一步見 [V1_RC3_PREREQUISITES.md](V1_RC3_PREREQUISITES.md)。只可等待A01唯讀盤點授權，不自動新建；雲端/真機/成本/備份皆PENDING，正式NO-GO不變。

rc.3 本地84/84 PASS（原72+新12），Browser/28尺寸PASS。沒有Staging/正式部署、正式資料存取或Git推送。唯一雲端動作是Firebase專案清單唯讀嘗試，失敗且inventory仍UNKNOWN，不因此建立新Project。詳見 `V1_RC3_STAGING.md`、`V1_RC3_TEST_REPORT.md`、`V1_RC3_OPERATIONS.md`、`V1_RC3_RELEASE.md`。

**本地準備：PASS。獨立Staging建置：待Project/費用/操作逐項核准。Staging驗收：PENDING。正式確認/真機/店家資訊：BLOCKED或PENDING。正式營業：NO-GO。** 新工具預設dry-run/交易關閉，環境flag不代替人類核准；不能以84項本地測試冒充真實雲端/成本/還原證據。

rc.2 歷史基準：72/72 PASS（原45+新27），交易僅固定demo Emulator；現金實作/欄位見 `V1_RC2_CASH_PAYMENT.md`。現金政策已確認，不再列缺失；雲端與正式狀態仍未驗證。

**正式營業：NO-GO。** 缺雲端設定/驗收、真機、備份、營運資訊与授權；本地成功不能解除这些阻礙。沒有尚待掩蓋的本地重大安全驗收失敗，但正式站現況未知，不能據此宣稱正式站沒有漏洞。

**下一階段：可進入「經授權的獨立Staging建置與驗收」，不是已完成Staging GO。** 先由店家核准測試project/费用，管理者提供設定與UID/DB location；使用隔離產物/fixture驗收、多實例矩陣與回復演練，再補真機與政策。正式部署必須另行明確授權。
