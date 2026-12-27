# rc.3 店家設定、監測及還原

日期：2026-10-13。已確認只有店名「社區團購站」、線上預訂到店取貨付現。下表空白保持待填，不由工程師編造。

## 店家填寫清單

| 項目 | 店家正式內容 | 程式/驗收落點 |
| --- | --- | --- |
| 店名 | 社區團購站（已確認） | storeConfig.name |
| 付款 | 到店取貨時付現金（已確認） | paymentPolicy/rc.2 |
| 客服電話/LINE與窗口 | 待填：方式、帳號/連結、聯絡時段 | contactLabel/contactUrl，舊查詢碼核身 |
| 門市/取貨地址 | 待填：完整地址/樓層/入口 | pickupLocation；每商品/訂單快照核對 |
| 營業時間 | 待填：星期/時段/休息與臨時公告 | openingHours |
| 取貨時段及說明 | 待填：商品到貨/可取/核對方法 | pickupPolicy + 商品pickupTime |
| 取消期限/受理方式 | 待填：截止點、客服核身/同意人 | changeAndCancellationPolicy |
| 未取貨處理 | 待填：保留/通知/後續處理 | pickupPolicy/店員SOP；不擅自取消 |
| 已領商品退貨與退款 | 待填：商品條件、申請/核准、實物回庫/食品不可販售處理 | 政策及手動庫存核對，不由cancel狀態推定 |
| 現金退款核准/覆核 | 待填：可執行人、核對/交付/簽收方法 | 授權UID、原paidAmount、refund audit |
| 隱私告知 | 待填：用途/保存/刪除/負責窗口 | privacyNotice；需要正式審閱 |
| 購物條款 | 待填：商品/交付/取消/爭議 | 店家核准後才整合，未加假法律文字 |
| 正式管理員UID及職責 | 待填：各UID/授權來源/撤權人 | 可信任claims或adminUsers，不上公開表 |
| 每日/尖峰量 | 待填：每日單數、最大同時數、每分鐘數、共用Wi-Fi | capacity/壓測門檻 |
| 值班/事故/備份人 | 待填：負責人、替補、聯絡管道 | 監測告警/維護/還原簽核 |
| 預算/可接受損失 | 待填：幣別/月額/單次測試額、RPO/RTO | operations budget與備份策略 |

正式UID/聯絡資訊使用受控文件；不要把Token/服務帳號JSON/Secret寫入本清單或Git。原storeConfig未知欄位仍空白，本輪沒把表中待填文字當成正式對外政策。

## 現場現金作業

找單、核對編號/商品/數量/應收、輸入交付現金、看找零、真正收款/找零/交貨後確認。paidAmount只記應收；交付額不是收入。已收過的單只交貨，不能再收。
已付款取消標待退款，不等於現金已退。實際全額退回後才確認退款；保留原receipt/operator/time，未知金額不可猜。已领商品取消仍沿用預留量回補，**不等於實物退回/可重新販售**，店家先制定政策/人工核對。
系統記錄人工聲明，不能感測現金；一人操作/另一人覆核由店家決定，不自行虛構已有人負責。

## Logging/監測/成本

- 觀測窗口：部署前後時間/版本/region、HTTP P95/P99、5xx/timeout/429、transaction abort/retry、記憶體/instances、AppCheck valid/invalid、Firestore讀寫/儲存/成本與金融/庫存一致性。
- 現有Function warning只含code/duration，不記姓名、手機、查詢碼、Token/Secret。Cloud Log保留期/存取IAM與追踪樣本需核准；可以project/runId與時間窗口核對，不把PII做label。
- 設50/80/100%與預測超支通知、測試單次預算、責任人。告警不是硬上限，不保證即時；費用/匯出作業訊號可能延後。核准監測成本，勿自行加BigQuery或複雜帳本。[官方預算說明](https://firebase.google.com/docs/projects/billing/budget-alerts)
- 發現任何重複單、錯額、個資越權/重收或不一致，立即可信任端關acceptingOrders。暫定5分鐘窗5xx/timeout>1%停單、2分鐘接手/5分鐘維護是待店家核准提案，不冒充營運承諾。
- Runner的FirestoreReads/Writes/measuredCost=null就是未量測；從Cloud Monitoring/Billing取得實際數與窗口/日誌連結後再簽核。Functions逐函式maxInstances10不是整個專案10個，也不是費用cap。

前置條件確認補充：上述maxInstances10只明確設定於14個Callable，projectWish trigger目前未套用，部署前另核准其資源設定。服務級Spend Cap與通知的適用/延遲、Logging/Monitoring/Secret等費用、逐步授權見 [V1_RC3_PREREQUISITES.md](V1_RC3_PREREQUISITES.md)。Spend Cap暫停Functions亦可能中斷查單/收退款；不自動解除、不放寬Rules繞過。維護false不是全部服務停機，公開Firestore/管理/trigger/儲存仍可能計費。

## 備份與獨立還原

managed匯出可能計費，需先核准來源Staging、另個空白restore project、GCS bucket/prefix/location/保存/最小IAM、RPO/RTO。正式備份另核准，這輪不讀/搬正式客人資料。
完整保留：products/productImages/productCategories、orders/publicOrders、orderCounters/orderRequests/orderAccess/orderAudit、wishes/publicWishes/wishVotes/wishlists、announcements、受控adminUsers/commerceRuntime及必要RateLimit資料。
Firestore export不包含Rules/index definitions/Auth帳號/Secret/IAM/靜態網站/營運設定，分別存受控版本/操作清單。WISH_HASH_KEY須有可用安全復原版本，不能為恢復方便換key讓判重失效。

1. 停止新單及所有管理/腳本寫入，排空在途交易，記錄最後ID/count/預留/金融audit與來源版本；維護只停新單，不會阻止其他管理寫入，所以還原快照期間另限制所有writers。
2. 先執行plan-only工具，人工核對bucket/target與費用；另核准後才由管理者執行真正export。
3. 等export operation SUCCESS，記錄真outputUriPrefix/metadata/checksum/count；未完成/取消的export不可import。
4. 在獨立、空白、隔離且關接單的restore project配置安全Rules/indexes/Auth/Secret/IAM；不是回正式庫覆蓋，也不是同個Staging匯入當回復。工具不自動建立或寫入target。
5. 另核准後import完整完成快照，保存operation成功證據。匯入會覆寫同ID、保留未涵蓋的文件，且不觸發Functions，不能靠願望trigger自動重建遺失摘要；只匯進空白隔離target。[官方匯入行為](https://firebase.google.com/docs/firestore/manage-data/export-import)
6. 在隔離target核對每單ID/version/金額/商品/數量、public白名單、counter>=既有最大序號、request/access存在/雜湊、私密碼原單可查及同request可恢復、原付款/退款audit一筆且operator/time/amount不遺失，維護false新單拒絕。
7. 用人工資料另核准受控開target測下一個ID，不覆蓋舊ID，庫存/投票判重正確；結束再關維護。人工測試codes只存受控短期工具，不寫公開證據。
8. 記錄耗時/差異/缺漏/操作者/負責人簽核，先達成核准RPO/RTO再談正式GO。匯出成功不是還原PASS。

```sh
# 永不執行命令、拒絕--apply；沒有完成exportUri時只列export計畫。
node scripts/staging-backup-plan.js test-results/staging-config.json test-results/staging-operations.json
```

本輪只有demo記憶體資料的邏輯snapshot/restore測試PASS，不是Cloud Storage備份、真Secret還原或災難復原驗收。安全Rules不回退；不能盲目把快照覆蓋已成功的新營業訂單。

## 事故演練記錄

每情境記時間/值班人/版本/偵測/關單時間/資料影響/修復/復核/再開授權；以下Cloud結果全部PENDING。

| 情境 | 安全措施 | 驗收 |
| --- | --- | --- |
| Functions故障/發布部分失敗 | 關新單、留安全Rules/安全維護UI；只回前個已驗收安全API | 在途查request無重複/丟失；健康+授權+AppCheck後才再開 |
| 新Rules+舊快取/舊後台 | 原始訂單寫入保持拒絕，刷新/發新版 | 舊session拒絕而公開商品正向成功 |
| 回應丟失/timeout/配額 | 原ID/code保留、等執行終了resolve，系統性錯誤關單 | 同單/庫存一次、無另收退款 |
| AppCheck或管理員誤擋 | 維護中修domain/token/UID/IAM，不解除安全強制 | 合法成功，缺失/錯誤/普通權限拒絕 |
| 備份/查詢碼/金融audit缺漏 | 不開target、不推定付款、不恢復公開查單 | 完整ID/憑證/原實收/退款對照後簽核 |

Token/IAM/Secret若外洩需專門事件處理和受控撤權；不在文件貼出敏感值。正式事故操作需要正式環境独立授權。
