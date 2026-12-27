# 社區團購站 rc.3 Staging 準備

日期：2026-10-13。Staging 是與正式店分開的測試店，商品/客人/現金操作皆用人工資料。
**rc.3 開發未建立/部署雲端資源、未推送、未讀寫正式 Firestore、未開正式接單。** 先前只有一次 Firebase 專案清單唯讀查詢，結果失敗；本次前置條件確認沒有再次查詢雲端。

前置條件確認與逐項核准清單見 [V1_RC3_PREREQUISITES.md](V1_RC3_PREREQUISITES.md)。已完成本地 CLI/登入 metadata 檢查；根因仍 UNKNOWN，不因失敗認定 Staging 不存在。

## 現況与邊界

- 客人站 `/Users/chenlilun/Documents/buy`：customer-site，HEAD a5afc538f01c3c46e1f403c12bff16dbab896d20。
- 管理 worktree `/Users/chenlilun/.codex/worktrees/commercial-admin/buy`：detached HEAD f20265b646864ada449890119c635b2b16fc4207。
- 兩站 rc.1/rc.2 未提交修改完整保留；沒有 reset/fetch/push/新分支。工作樹有舊 Rules 修改，不代表本輪又改 Rules。
- rc.2 現金、私密查單、版本/原子交易、CRUD/維護架構沿用。Functions Node22、第2代，14個 Callable + 1個願望投影 trigger。正式 App Check 強制，只有 Emulator 豁免。
- 兩站原始 commerceConfig.enabled 仍 false，region 實際雲端位置尚未確認；不以 demo 的 asia-east1 代替。
- 本輪未改 Collections、Rules、Functions 商業程式或顧客/後台 UI。只強化本地 Staging 工具、驗收與文件。

## 既有 Project 盤點

2026-10-13 執行 Firebase CLI projects:list --json --non-interactive：exit2，Failed to list Firebase projects；沒有得到可採信的專案清單。原因未確認，不冒稱是無專案或一定是未登入。
本地只有空白範本，沒有 test-results/staging-config.json 或 .firebaserc 可確認 Staging。使用者尚不確定 Staging 的意思，沒有提供 projectId，也沒有部署/費用授權。
**狀態 UNKNOWN / 待管理者核對，不能直接新建以免重複。** 管理者核對登入帳號、網路/IAM，在 Console 確认所有既有 project 的ID、歸屬、資料與billing。

```sh
node scripts/staging-inventory.js
# 只有已有唯讀專案清單權限才執行；不建立資源。
node scripts/staging-inventory.js --read-cloud
```

此工具預設只查本地；讀雲端失敗輸出UNKNOWN，不顯示權杖/完整登入日誌。名字含staging不是隔離證明，必須核對ID與資料。

本次本地確認：專案 CLI 15.33.0、全域 CLI 14.19.1、Node24.21.0 相容；有1組登入快取，access token過期但refresh token存在，雲端有效性未驗證。無ADC、無gcloud、無已填Staging設定/ID，舊錯誤詳細日誌不存在。缺.firebaserc不會直接造成projects:list失敗；下一次唯讀清單/重新登入/IAM都需分別核准。

## 設定範本與前置條件

保留 config/staging.example.json 的空白 web config/region/location/AppCheck/兩站origin/adminUid。新增 config/staging-operations.example.json 記錄人工核對與核准。填好的檔案放 git-ignored test-results，不填實際Secret/短期Token於JSON或Git。
checkbox是操作者聲明，不是雲端驗收證據；附真實Console/日誌/操作版本結果後才可填true。

| 資源 | 核對/準備 | 目前 |
| --- | --- | --- |
| Firebase Project | 先盤點/選擇獨立ID，確認無正式資料 | UNKNOWN |
| Billing/IAM | Blaze、預算/接收人、部署與runtime最小權限，短期ADC | 待核准 |
| Firestore | Native/default DB、實際location、測試空間與維護false | 未驗證 |
| Auth | 啟用既有Email/Password；兩個不同人工管理帳號、普通帳號；合法domains | 未驗證 |
| Admin UID | 由可信任環境設adminUsers.enabled或claim，不給網站寫名單 | 待提供/核准 |
| Functions | 既有15 exports，region/Node22、資源上限、健康/授權/AppCheck | 未部署 |
| App Check | staging web app/domain/key/provider；有效/缺失/無效請求；Firestore enforcement另核對 | 未設定/測試 |
| Secret Manager | 獨立穩定WISH_HASH_KEY、最小accessor、保管/還原人；不可與正式共用或任意輪替 | 未設定 |
| Rules | 既有安全檔案、角色矩陣、原始訂單寫入永拒、傳播/舊session正負控制 | 本地PASS、雲端PENDING |
| Indexes | 匯出既有索引再合併candidate，人工核准JSON，不拿空清單覆蓋 | 未核准/部署 |
| 人工資料 | 既有fixture + runner帶runId商品/訂單/許願，只人工身份 | 本地PASS、雲端PENDING |
| Logging/監測 | code/duration/版本，錯誤/延遲/AppCheck/讀寫/成本及值班責任 | 待設定 |
| Static sites | 兩個隔離HTTPS origin，不發布到現有正式GitHub位置，無自動hosting建立 | 待核准 |
| 備份/還原 | staging GCS prefix、另外空白restore project、IAM/保存/費用 | 待核准 |

## 本地工具

本輪新增：config/staging-operations.example.json；scripts/staging-release-core.js、deploy-staging.js、staging-inventory.js、staging-acceptance-core.js、staging-backup-plan.js；tests/unit/rc3-staging.test.js、tests/integration/recovery.test.js；四份V1_RC3文件。
修改：scripts/staging-config.js、prepare-staging.js、staging-acceptance.js；tests/unit/staging.test.js、tests/callable/api.test.js；V1_GO_NO_GO/V1_ROLLOUT/V1_RC1_DEPLOYMENT文件。沒有修改admin worktree程式或原Functions/Rules/資料契約。

| 檔案 | 行為 |
| --- | --- |
| scripts/staging-release-core.js | Project/核准/預算/環境/容量防呆、明確Functions filters與鎖檔轉換 |
| scripts/deploy-staging.js | 預設dry-run；--prepare只做本地隔離產物；--apply另需人類核准+project flag+維護false |
| scripts/prepare-staging.js | 預設產物enabled=false；--enable-commerce另需已核對的operations與project確認，不開server維護 |
| scripts/staging-acceptance.js / staging-acceptance-core.js | 1/5/10/20/50各至少3輪、門檻、私密查詢、願望、rc.2雙人收現/退款/統計 |
| scripts/staging-backup-plan.js | 只列export/import計畫，永不執行、拒絕--apply；import需要完成export真URI与另個target |
| scripts/probe-security.js / maintenance-control.js | 原工具保留，正式Project禁止；讀寫/維護需要獨立staging核准 |

部署產物固定 test-results/staging/deployment，包含Functions src/package/獨立production lock、只有region的.env、Rules/有核准才含indexes、摘要manifest。原始正式配置不改。Functions分兩批指定已知名稱（8+7），無force/刪除/自動開單；實際CLI filter已本地核對。CLI成功紀錄不等於健康或驗收成功。
鎖檔由目前workspace lock的非dev/非link packages產生，已npm offline ci dry-run通過；雲端build仍PENDING。

```sh
# 僅本地dry-run，不需要也不會執行部署。
ADMIN_WORKSPACE=/Users/chenlilun/.codex/worktrees/commercial-admin/buy node scripts/deploy-staging.js test-results/staging-config.json test-results/staging-operations.json functions
# --prepare 在人工條件完整時產出本地bundle，仍不部署。
```

真正--apply需要獨立核准，不因本文件或環境變數存在就當作已授權。腳本不建立Project/DB/Auth/Secret/Budget/Hosting，不自動發布兩站；相關Console/IAM動作需逐項核准。

## 費用與核准清單

請店家逐項核准：選用/建立哪個測試project、Blaze及月/單次測試預算/幣別、DB/Functions region、服務與權限、兩站host/domain、管理測試UID、Secret、監測/告警、indexes、人工寫入與壓測、GCS/備份/還原專案。正式站操作另一次授權，不包含於Staging核准。

沒有虛構月費。Firestore讀寫/儲存/網路、Functions執行/冷啟動/build/Artifact Registry、Secret、Logging、GCS/備份/PITR/還原都可能計費。maxInstances是每函式上限，minInstances=0不是免費保證。
默认三輪矩陣至少258張人工單，另有商品/查詢/重試/收退款/監測讀寫。14次61秒間隔至少約14分鐘，不能忽略測試量和保留資料成本。實際讀寫/費用由雲端監測/Billing填，不把程式估算當測量。
operations內月預算、单次測試額、接收人與50/80/100%告警先由店家確認。**預算警示不會自動停服務或硬性封頂**；monthlyLimit/testRunLimit只表示核准目標。2026-10-13核對官方文件，服務級Spend Cap仍為Preview，適用Functions等特定服務，Firestore/Logging不在Firebase適用清單；計費延遲超額仍收費，不能當整張帳單硬上限。詳細費用/IAM與暫停恢復風險見PREREQUISITES，不以自動關billing當回復手段。[官方預算說明](https://firebase.google.com/docs/projects/billing/budget-alerts?hl=en)、[Spend Cap限制](https://firebase.google.com/docs/projects/billing/spend-caps)
本地確認14個Callable有明確資源限制；projectWish trigger只設定document/region，不繼承Callable maxInstances10。其資源/費用設定須部署前確認並核准，本輪未修改Functions。
managed export/import另需billing，按文件讀寫及GCS儲存計費。[官方匯出還原](https://firebase.google.com/docs/firestore/manage-data/export-import)

## 效能與真實證據

待提供每日量、尖峰同時/每分鐘量。範本P95≤5秒/P99≤10秒/max≤60秒、100%成功/0timeout/0錯額超賣重複個資越權只是**待核准提案**，未確認需求不可開壓測。
runner要求3-10輪、完整15組起才可PASS矩陣；缺樣本/失敗/超門檻直接FAIL。超過50並行、共用測試IP60/min或接近9999/day需另核對容量/多IP方法，不能自行放寬濫用防護。
記錄HTTP P50/P95/P99/max、成功/失敗/timeout/5xx、commit數/唯一ID/sold/摘要；cloud cold/multi-instance/retry/讀寫/成本欄位保留PENDING/null，人工附日誌與監測連結。不將Emulator延遲作雲端結果。
API runner不替代Browser CRUD、商品搜尋/排序/圖片、採納開團、cached頁面、弱網與五種真機驗收；明細見TEST_REPORT与RELEASE。
