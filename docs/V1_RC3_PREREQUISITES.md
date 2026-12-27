# rc.3 Staging 建置前置條件與逐項授權

確認日期：2026-10-13。本輪只做本地診斷、官方文件核對與程序準備；沒有再次查詢雲端專案清單、重新登入、改 IAM、建立資源、部署或存取正式資料。

## 1. 環境邊界

| 環境 | Firebase Project ID | 本輪許可 |
| --- | --- | --- |
| 正式 | community-group-buy-6d7ef | 排除；不讀寫資料、不部署、不改 Billing/IAM |
| Staging | 待提供，狀態 UNKNOWN | 只準備本地範本；所有雲端步驟待核准 |
| 隔離還原 | 待提供，且必須不同於正式及 Staging | 尚未建立或核准 |
| 本地 Emulator | demo-community-shop | 既有測試專用，不是 Staging 雲端 Project |

本文的 `STAGING_PROJECT_ID`、`RESTORE_PROJECT_ID` 是待填名稱，不是已存在的專案。每次核准必須替換成完整真實 ID、指定操作者、動作、費用範圍與時間；ID 未確認就停止。環境變數或範本 checkbox 不代替人類核准。

Staging 是一間與正式店完全分開的「測試店」：獨立 Firestore、Auth、Functions、App Check、Secret、網域及人工資料。不能只換網站 URL 卻共用正式資料庫，也不匯入正式顧客資料。

## 2. Firebase 查詢失敗的本地診斷

本次直接讀取套件版本、CLI 實作與本地登入檔；未啟動 CLI 登入/更新檢查，未刷新權杖，未輸出帳號、Token、Secret 或憑證內容。

| 檢查 | 實際結果 | 可下的結論 |
| --- | --- | --- |
| 專案 CLI | node_modules/firebase-tools 15.33.0 | rc.3 inventory/deploy 工具固定用這個版本 |
| 手動 firebase | /usr/local/bin/firebase，全域 14.19.1 | 手動命令與專案工具版本不同；不是已證實的失敗原因 |
| Node | v24.21.0，符合專案 CLI engines | 目前沒有本地 Node/CLI 不相容證據；Functions runtime 仍沿用 Node22 |
| 本地登入檔 | 可讀、有效 JSON，1 組帳號資料 | 有登入快取，不等於雲端認證成功 |
| 權杖 metadata | access token 已過期；refresh token 存在 | access token 正常會到期；更新權杖有效性/撤銷與 OAuth scopes 尚未雲端驗證 |
| 帳號選擇 | 本工作目錄沒有指定其他 active account | 預設會使用本地全域帳號；是否為有權帳號待核對 |
| 環境覆寫 | 未設 FIREBASE_TOKEN、GOOGLE_APPLICATION_CREDENTIALS、GCLOUD_PROJECT、GOOGLE_CLOUD_PROJECT、HTTP(S)_PROXY、Emulator 連線環境變數 | 沒有這些覆寫；不能因此排除 DNS、TLS、防火牆、網路或組織政策 |
| ADC | 未找到預設 ADC 檔，未設 ADC 路徑 | CLI 登入不等於 Admin SDK ADC；部署前維護檢查/雲端 runner 的可信任身分尚未準備 |
| gcloud | 本機 PATH 找不到 | 可由管理者使用 Console/Cloud Shell；若安裝及登入本機 SDK，須另核准 |
| Project 設定 | 無 .firebaserc；無已填 staging-config / staging-operations | 不能確認 Staging ID；projects:list 本身不要求 .firebaserc，不能將缺檔當成查詢失敗原因 |
| 舊失敗證據 | 既有紀錄 exit 2、Failed to list Firebase projects；目前無該 firebase-debug.log | 缺 HTTP 錯誤/底層原因，根因仍 UNKNOWN |

本地 CLI 原始碼核對：`projects:list` 會先認證，再分頁 GET Firebase Management API `/v1beta1/projects`；各種底層錯誤都可能被包成同一個 exit 2。不能只靠這句訊息區分未登入、401、403、配額、服務錯誤或網路失敗。

官方專案清單只涵蓋呼叫帳號可存取的專案，且具最終一致性；清單為空也不是所有帳號/組織均無 Staging 的證明。[projects.list 官方契約](https://firebase.google.com/docs/reference/firebase-management/rest/v1beta1/projects/list)

### 下一次診斷，僅獲准後執行

第一個核准只需「A01：使用現有登入，唯讀列出可存取專案 metadata」，不包含重新登入、建立專案、讀 Firestore 或部署。固定用專案內 CLI：

```sh
# 待 A01 核准；本輪沒有執行。--project 不能將此帳號清單限制為單一專案。
./node_modules/.bin/firebase projects:list --json --non-interactive --debug
```

此命令可能刷新 OAuth 權杖並更新本地登入快取，也會產生診斷日誌；不改雲端資源。清單可能包含正式專案的名稱/ID，但不讀任何正式客人文件。日誌保存於受控、git-ignored 位置，只回報 HTTP status、錯誤 code、API host、時間及選用 CLI，不公開完整日誌、header、Token 或帳號資料。

| 新證據 | 下一步，須另核准 |
| --- | --- |
| 401 / invalid_grant / 認證撤銷 | 管理者核對帳號後親自執行 `./node_modules/.bin/firebase login --reauth`；多帳號可用 `login:add` / `login:use <管理者Email>`，不先 logout 刪除既有登入 |
| 403 / PERMISSION_DENIED | 專案擁有人核對 metadata 權限、組織限制/服務使用權；只對確定的候選 Staging ID 申請必要 IAM，不直接升 Owner |
| ENOTFOUND / ETIMEDOUT / TLS 或連線失敗 | 另核准檢查 OAuth 與 firebase.googleapis.com 的 DNS/TLS/代理/防火牆；不關 TLS 驗證、不自動更換網路設定 |
| 429 / 5xx | 記錄 request 時間/服務錯誤，有限次退避重試；不建立新專案繞過問題 |
| 查詢成功但候選專案缺席 | 管理者用正確帳號/組織 Console 與已知 ID 核對；未確認前不新建 |

重新登入由管理者在自己的瀏覽器完成，不將密碼、驗證碼、服務帳號 JSON 或 OAuth 權杖貼到聊天。相關命令見 [Firebase CLI 官方文件](https://firebase.google.com/docs/cli)；`--reauth` 也已從本地 15.33.0 command 實作確認。

## 3. Staging 必要條件與 IAM 分工

所有雲端項目目前均 PENDING。先唯讀核對已存在的資源，再對缺少的部分逐項核准，不自動重建。

| 項目 | 必填/成功條件 |
| --- | --- |
| Project | 真實 ID、project number、擁有人/組織、可用帳號、無正式資料的確認；與正式 ID 不同 |
| Billing | Blaze、已連結 Billing account、帳單幣別、月預算目標/單次測試目標、通知接收人與費用承擔人；未核准不連結/升級。Functions 雲端部署需要 Blaze |
| Firestore | Standard/Native、(default) database、真實 location、既有 Rules/indexes metadata；location 先核准，不猜 asia-east1；測試資料只在隔離 DB |
| Functions | 現有 15 exports、Node22/gen2、COMMERCE_REGION、build/runtime/Eventarc 身分與必要 API；全部維護關閉下部署/驗健康 |
| Auth | 既有 Email/Password 流程、Staging 授權網域；兩個不同人工管理員 UID 加一個普通人工帳號；不得共用正式使用者 |
| 管理授權 | 可信任端設 adminUsers.enabled 或既有 admin claim，保留撤權流程；UID 不是 IAM 帳號，不能混同兩種授權 |
| App Check | Staging web app、實際 provider/key、兩站 hostname、有效/缺失/無效 token；延續現有 reCAPTCHA v3 整合，不擅自改 provider；核對 provider 額度/費用與 TTL |
| Secret | Staging 專屬穩定 WISH_HASH_KEY、版本 reference、保管/復原人；runtime 只可讀這個 Secret，不共享正式 key、不為測試任意輪替 |
| 網域 | 獨立客人/後台 HTTPS origin、customerBaseUrl；Auth domains/reCAPTCHA/App Check/分享 URL 一致；不使用現有正式 GitHub 發布位置 |
| Rules/indexes | 安全 Rules 保留；原始交易資料寫入永拒。先核對既有索引再合併核准，不以空表替換；雲端傳播與 READY 證據另驗 |
| 監測 | Logging/Monitoring/成本窗口、通知接收人、值班/停測人、測試結束時間；不記顧客個資或 Secret，不自動建 BigQuery |
| 人工資料 | fixture/runId、人工電話/姓名、保留與清理方案；不搬正式資料；清理也是需授權的寫入，保留稽核/序號/查詢憑證 |
| 備份演練 | 另個空白 restore ID、核准 GCS bucket/prefix/location/IAM/保存期限與成本；Firestore export 不包含 Auth/Secret/Rules/IAM |

雲端部署須符合 [Functions 的 Blaze 條件](https://firebase.google.com/docs/functions/get-started)，兩站 App Check 設定須依 [官方註冊要求](https://firebase.google.com/docs/app-check/web/recaptcha-provider) 核對。

gen2 建置盤點還需核對 Cloud Functions、Cloud Run、Cloud Build、Artifact Registry、Eventarc、Pub/Sub、Firestore、Secret Manager 等相依 API/服務代理，以及 Firebase Management/Auth/App Check 的管理設定。這是待盤點範圍，不是本專案已啟用清單；API 啟用屬 B03，不在唯讀 A01/A02 授權內。

### 權限按用途授予，不共享正式權限

下表是權限申請範圍，**不是已授予的 IAM，也不是可直接套用的完整角色包**。候選 ID、部署者、build/runtime/service agents 未確認，因此實際綁定須由擁有人核對組織政策與 gen2 預設服務帳號後批准。

| 用途 | 需要核對的權限/角色 | 限制 |
| --- | --- | --- |
| metadata 盤點 | firebase.projects.get、resourcemanager.projects.get/list；核對 IAM 時才加 getIamPolicy，其他 Firebase 管理唯讀依官方必要權限 | 不為盤點要求 datastore.entities.get/list、Auth 使用者匯出或 secretmanager.versions.access |
| 建立 Project/加 Firebase | 對指定組織/folder 的專案建立與 serviceusage 啟用能力，Firebase 加入權限 | 由管理者依確定 ID 單次操作；不是 deploy 核准的一部分 |
| Billing/預算/Spend Cap | 專案連結 Billing 的權限與指定帳單帳戶權限；Spend Cap 官方列 Billing Account Administrator、Project Owner，或 Costs Manager + Project Editor 等組合 | 由既有有權管理者操作；不將 Billing/Owner 給 runtime 或一般店員 |
| Functions deploy | Firebase 官方列 Cloud Functions Admin；Cloud Run functions 也列 Developer/符合需求的自訂角色選項，加上 runtime/build SA 的 Service Account User（iam.serviceAccounts.actAs） | actAs 僅指定 Staging SA；另核對 API/Artifact Registry/Eventarc 需要，不能假設 Firebase 一般角色就能完成 gen2 deploy |
| build/service agents | 實際 Cloud Build SA 的 builds.builder/等效最小建置權限與 Artifact Registry/GCS 存取、Functions/Eventarc 管理服務代理 | 先確認實際 SA，不猜舊預設；服務代理角色不授予人類或應用 runtime |
| Functions runtime | 隔離 Staging Firestore 的必要讀寫（例如經核准的 datastore.user）及單一 Secret 的 secretAccessor | 不授 Owner/Editor，不加正式庫或其他 Secret 存取 |
| Auth/App Check/Rules/indexes 管理 | 對應服務的管理角色或自訂最小權限，由指定配置操作者使用 | 設定與部署授權分開；一般店員只有應用層 admin 授權 |
| 測試 runner / 維護 | 可信任 Staging ADC：人工 DB 核對/寫入、維護文件操作；runner 撤銷檢查需 Auth 使用者讀取權限 | 與 CLI 登入分開；不用長期 SA key。短期/可撤銷身分須另核准，不申請正式權限 |
| 觀測/還原 | Logging/Monitoring/Billing 唯讀；備份另需 datastore export/import 與指定 GCS 權限 | 觀測帳號不預設具有 DB 寫入；export/import 只核准來源/目標 ID 與指定 bucket |

上述申請須對照 [Firebase IAM 必要權限](https://firebase.google.com/docs/projects/iam/permissions) 與 [Cloud Run functions 部署身分要求](https://docs.cloud.google.com/functions/docs/reference/iam/roles)，並由擁有人核准真正綁定。

若管理者選用 Console/Cloud Shell，可在核准 A02 後查看指定 Staging 的 Project settings、IAM、Billing、Firestore database location/indexes、Auth provider、App Check 註冊、Functions 設定與 Secret **metadata**；不開客人文件或 Secret value。本機目前沒有 gcloud，未安裝/登入；ADC 或 SDK 安裝是另一步，不能把 CLI login 當 ADC 已完成。

## 4. 費用防護，不承諾硬性封頂

官方文件核對日：2026-10-13。以下適用於現有服務選擇，設定前仍須核對指定 Staging 的 Console 可用性、Billing 幣別/SKU、region 與組織條件；目前沒有雲端帳單/用量可量測，不虛構月費。

| 工具 | 效果 | 限制 |
| --- | --- | --- |
| Alerts-only budget | 設專案 All services 的實際/預測費用通知，月預算與單次測試目標、接收人 | 只通知，不停服務；資料/通知有延遲，不能封頂。範本 monthlyLimit/testRunLimit 是核准目標，不是雲端限制 |
| Service-level Spend Cap | 現為 Preview；官方 Firebase 適用清單包含 AI Logic、App Hosting、Functions、Extensions；本專案相關的是 Functions 底層 Cloud Run functions | 單一專案/單一適用服務/月度；Firestore、Logging 不在此清單，不能將其他服務或整張帳單視為受保護；延遲超額仍收費 |
| Spend Cap 暫停/恢復 | 到達門檻會暫停適用服務的新使用；按 gross cost、不計 savings/credits | Preview 無 SLA；未人工解除也會下月自動恢復；解除後若不重新設定，本月剩餘期間可能無 cap。解除/提高額度另需費用核准 |
| maxInstances/配額/維護 | 控制擴展及接單、測試量、測試時間 | 不是金額上限；維護只停新單，既有查詢/管理/公開 Firestore/trigger/儲存仍可能產生成本 |

這些區別已依 [Budget alerts 官方限制](https://firebase.google.com/docs/projects/billing/budget-alerts?hl=en) 與 [Spend Cap 適用範圍及限制](https://firebase.google.com/docs/projects/billing/spend-caps) 核對，兩者都不保證最終帳單不超過目標。

Spend Cap 若暫停 Functions，查單、復原、收款/退款 API 也可能不可用；不能用放寬 Rules 繞過。值班者先停測/維護與核對在途 request，再由有權者另行批准恢復，不自動 Lift、不把自動停 Billing 當回復方案。

### 費用來源與最小控制

| 服務 | 可能費用 | 待核准控制 |
| --- | --- | --- |
| Functions / Cloud Run functions | 請求、CPU/記憶體執行時間（含冷啟動）、網路；build、Artifact Registry、Eventarc 等相依服務可能另計 | Staging 不預留暖機，核對逐函式參數、服務 cap 與錯誤量；先少量 smoke 再整批，禁止無限 retry |
| Firestore | 文件及索引讀取、寫入/刪除、儲存/索引、網路；listener 重連/更新亦可能讀取；PITR/backup/restore/export 另計 | 人工資料有上限/保留期限，核對 listener/runner 讀寫，現有 rate limits 保留；不因壓測自行開 PITR 或刪稽核 |
| Logging / Monitoring | 超免費額度的 log 儲存、超預設保存期、重複路由；自訂 metrics、uptime/synthetic checks、部分告警/API 亦可能計費 | 單一必要路由、經核准保存期、一般 debug 限量；保留錯誤/交易與必要安全稽核，不全關日誌省費 |
| Secret Manager | active versions 與讀取操作；免費額度可能以 Billing account 共用 | 一個穩定測試 key、最小 accessor，安全保管既有版本；不任意銷毀或輪替 |
| Auth / App Check provider | 視身份產品方案、使用量、reCAPTCHA provider 配額/帳單條件 | 沿用 Email/Password、不啟用 SMS/會員或額外 provider；核對實際配置，不宣稱無條件免費 |
| GCS / 靜態 host / 備份 | 儲存、操作、網路、網域；export/import、restore project 的運行成本 | host 與備份分開核准、限制 prefix/保存，不自動買網域或啟用 App Hosting/BigQuery |

函式成本依 [Cloud Run pricing](https://cloud.google.com/run/pricing) 及 [Functions 建置相依費用](https://firebase.google.com/docs/functions/faq-and-troubleshooting) 核對；[Eventarc pricing](https://cloud.google.com/eventarc/pricing) 也須依事件來源與傳輸服務核對，不能假設每個事件都同價。其他費用依 [Firestore 計費](https://firebase.google.com/docs/firestore/pricing)、[Observability 計費](https://cloud.google.com/products/observability/pricing)、[Secret 計費](https://cloud.google.com/secret-manager/pricing)；Artifact 保留/清理政策需依 [Functions 資源管理](https://firebase.google.com/docs/functions/manage-functions) 另核准，不能自動刪除證據。

本地實作特別核對：14 個 Callable 明確為 maxInstances=10、minInstances=0、256MiB、CPU=1、concurrency=20、timeout=180s；**不是整個專案最多 10 個 instance**。`projectWish` trigger 目前只指定 document/region，未套用這組 Callable 限制；它的實際資源/擴展/費用設定須在部署前另行確認、核准或做最小本地調整。本輪不改 Functions，也不冒稱 15 個函式都已有相同限制。

最小成本作業：先核准月/單次目標與幣別，設定涵蓋 All services 的通知及 Functions cap（可用性待核對），指定現場停測人、保留超額緩衝；先 smoke，核對監測再批准至少 258 筆的三輪矩陣。發生任何錯額/超賣/越權、異常流量或預算疑慮立即停新請求並關 Staging 接單。成本資訊未到齊不簽成本 PASS；關接單也不代表費用歸零。

## 5. 可逐項核准的執行清單

所有「待提供」ID 都是阻擋條件。下表**全部未執行/未核准**，只有 L00 完成本地檢查。A01 的帳號級清單是唯一不指定單一 Project 的管理讀取，必須明確允許這個範圍。

| 編號 | 分類 | 操作/Project ID | 費用與成功判定 |
| --- | --- | --- | --- |
| L00 | 本地唯讀/文件 | 無雲端 Project | 完成：CLI/登入 metadata/設定/契約/語法/32 單元；不聯絡 Firebase |
| A01 | 雲端唯讀檢查 | 帳號可見的 Firebase 專案名稱/ID清單；Staging ID 尚未知 | 不觸發業務讀寫或建立付費資源；成功取得清單/或可分類失敗證據；不能保證整個帳號零費用 |
| A01b | 身分設定（條件式） | 無單一 ID；管理者選定帳號重新登入 | 只有確認認證問題才批准；OAuth 成功後重新 A01，不擴大授權 |
| A02 | 雲端唯讀檢查 | STAGING_PROJECT_ID=待提供 | 指定候選的資源/Billing/IAM metadata；確認隔離、地區/網域/現有服務；不讀正式或 Secret value |
| A03 | IAM/本地身分設定（條件式） | STAGING_PROJECT_ID=待提供；指定人類/build/runtime/test SA | 身分設定不開收費服務；擁有人提供最小必要權限，SDK/ADC 另核准；增權後的其他動作仍須批准，沒有正式權限 |
| B01 | 建立資源（只有不存在時） | 新 STAGING_PROJECT_ID=待提供 | A01/A02 與擁有人確認無可復用專案後才批准；不一併批准 Billing/部署 |
| B02 | 付費設定 | STAGING_PROJECT_ID=待提供；Billing account=待提供 | Blaze/費用承擔、通知及 cap/緩衝另簽；設定存在、通知接收人核對，不把設定成功當帳單封頂 |
| B03 | 建立/配置資源 | STAGING_PROJECT_ID=待提供 | Firestore/Auth/App Check/Secret/API/service agents/人工UID/監測/維護false；可能產生成本；逐項確認，Secret 內容不回報 |
| D01 | 部署 | STAGING_PROJECT_ID=待提供 | 只安全 Rules；維護false、合法公開讀+各角色拒絕與舊session/listener傳播通過；不部署 Functions/網站 |
| D02 | 部署 | STAGING_PROJECT_ID=待提供 | 只已合併核准 indexes；索引儲存可能計費；READY、無意外刪除 |
| D03 | 部署/付費執行 | STAGING_PROJECT_ID=待提供 | 現有 Functions 分批8+7，逐函式成本/SA核准；build/artifacts/執行可能計費；15 exports健康、App Check/Auth正負控制、維護仍false |
| D04 | 網站部署 | STAGING_PROJECT_ID=待提供；兩個 HTTPS host=待提供 | 隔離 customer/admin disabled 產物，不發正式 GitHub；host可能計費；配置/分享URL/hash一致，新單不能提交 |
| T01 | 測試（少量 smoke） | STAGING_PROJECT_ID=待提供 | 另核准短暫開人工接單及少量建單/收現/查單；讀寫/函式計費；正確後關false，尚不等於完整Staging PASS |
| T02 | 測試（完整驗收/負載） | STAGING_PROJECT_ID=待提供 | 先核准每日/尖峰量、門檻與單次目標；1/5/10/20/50各至少3輪+手動/真機，至少258單加其他操作；結束關false、保存一致性/監測/成本證據 |
| R01 | 建立資源/付費設定 | STAGING_PROJECT_ID=待提供 → RESTORE_PROJECT_ID=待提供；GCS=待提供 | 另外核准空白restore/儲存/IAM/保存/成本；不混入正式環境 |
| R02 | 備份/還原測試 | 上述兩個已核准完整 ID | export/import 讀寫/GCS計費；完成快照及還原ID/查詢碼/收退款/序號/維護核對，Auth/Secret等另證明，不覆蓋來源 |
| C01 | 測試收尾/資料管理 | STAGING_PROJECT_ID=待提供；restore ID如有另列 | 維護false、停止runner、核對在途、實際帳單/監測與保留/清理；刪除亦需另核准且可能計費，不自動清資料 |

每個建立/設定步驟都先檢查是否已存在；B03 可只核准 Firestore 或只核准 Auth 等單一服務。不以一次「同意 Staging」替代上述付費、部署、開測與還原的分別授權。Git push 與任何正式環境動作不在本清單。

### 下一輪最小核准單

| 欄位 | 待管理者填寫 |
| --- | --- |
| 第一項範圍 | A01：只列目前帳號可存取的 Project metadata，保留已遮蔽的失敗診斷；不讀 Firestore，不建/部署資源 |
| 核准 | 待使用者明確回覆；本輪不視為已授權 |
| 帳號 | 由管理者本機核對，不在公開文件填入 |
| 候選 Staging ID | UNKNOWN，盤點後再填並分別核准 A02 |
| 若需要重新登入/IAM | 另說明新證據、帳號/候選ID、權限與風險，等待 A01b/A03 |
| 若要建立/付費/部署 | 填真實ID、服務/地區、預算幣別與金額、操作人、時間及成功判定，再逐項批准 |

## 6. 驗收狀態及交接

- 本輪本地：32/32 單元重跑 PASS、語法 PASS、前後台共用契約 PASS、inventory local-only 顯示 cloudChecked=false/UNKNOWN。
- 原 rc.3：84/84 及 Browser/28尺寸是先前執行的歷史基準；本輪文件/前置診斷沒有改交易程式，未重跑43整合/9Callable/Browser，不新增或灌高測試數。
- Staging 雲端清單/建置/驗收、實際成本/通知/Spend Cap、還原、五種真機：全部未驗證/PENDING。
- 阻擋：根因/專案隔離未確認、無Staging ID、無費用/雲端操作核准、無可信任ADC/IAM、地區/網域/key/UID/預算未填、trigger資源設定待核准。
- 店家另需填客服、地址/營業與取貨時段、取消/未取/已領商品退貨退款/隱私購物政策、正式UID、每日及尖峰量，見 V1_RC3_OPERATIONS；不得虛構。

正式營業 **NO-GO**；下一步只能進入經核准的 A01/A02，不是開放正式接單。完整測試表仍沿用 V1_RC3_TEST_REPORT，發布順序仍沿用 V1_RC3_RELEASE；Functions成功不解鎖接單，任何安全Rules都不能回退成公開寫權。
