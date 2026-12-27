# rc.1 Firebase、Staging、發布與回復程序

rc.3 最新流程見 `V1_RC3_RELEASE.md`。prepare-staging現在預設enabled=false；staging-acceptance需第二份operations設定、兩個不同管理員Token和核准門檻，收尾關Staging新單。此處舊命令不能當成新版完整驗收或部署授權，歷史性能資料仍保留。

本文件是待核准操作手冊，不是部署成功紀錄。2026-10-13 未連正式資料、未建立雲端資源、未推送任一 remote。

rc.2 補充：現金政策與欄位見 `V1_RC2_CASH_PAYMENT.md`。發布順序/授權/隔離 guard 不變；須先於獲授權 Staging 更新 Functions（含 adminCashReport/adminUpdateOrder），再發兩站静態 bundle。prepare-staging.js 會包含新 js/css。原 Staging 下單矩陣不足以驗收現金，需另完成 rc.2 測試計畫的收退款/雙管理員/弱網/真機情境。本輪未執行任何雲端命令。

## 1. 設定對照與責任

| 項目 | 程式/預設 | 發布前確認 |
| --- | --- | --- |
| Project | 正式 web config 為 `community-group-buy-6d7ef`；demo 另隔離 | 正式擁有者核對；Staging 必須另一 project |
| Runtime | Node 22、`firebase-functions/v2` | 本地 Node 22 通過；雲端 build 待驗收 |
| Region | `COMMERCE_REGION` 必填；demo 固定 asia-east1 | 唯讀查 Firestore Console DB location；再依支援地區決定，前後台同步，不猜 asia-east1 |
| 資源 | 256MiB、CPU 1、concurrency 20、maxInstances 10、minInstances 0、timeout 180s | 每個函式各自上限，非整個專案只 10 台；冷啟動/多實例熱點成本待 staging |
| 客戶 timeout | 60s，待確認保存/重試 | 不是訂單失敗證明，先 resolve 原 request，禁止另建請求 |
| App Check | reCAPTCHA v3，正式 Callable 強制 | 確認兩站域名、provider 註冊；不能替代 Auth/admin 授權 |
| Secret | WISH_HASH_KEY，只有 wish create/vote 綁定 | Secret Manager穩定隨機至少 256-bit，限制 runtime accessor；不得前端/版本庫/日誌存放 |
| 維護 | 缺失預設停止；protected runtime doc | 可信任 IAM/ADC 工具控制；網站包含管理員也不能改 |
| Rules | 直接訂單寫入一律拒絕，admin 清單受控 | 本地通過不代表正式已生效；要保存正式現有 rules/indexes 匯出 |

部署者依官方 IAM 要求取得 Functions 部署、build、Artifact Registry、runtime service account 的必要權限與 `iam.serviceAccounts.actAs`；runtime 僅授予需要的 Firestore/Secret 權限。不要直接以 Owner 當日常 runtime，也不要產生永久服務帳號 JSON 放進 repo。ADC/短期身分由管理者設定；實際 project IAM 未核對，保持 BLOCKED。

Secret 設定後重新部署綁定函式才使用新版本。任意輪替會改變 HMAC 判重：新金鑰會將舊手機視為新票。先停相關寫入、設計雙版本判重與私密資料核對、Staging 演練後才輪替；原金鑰/版本須有受控復原途徑，不刪除旧 Secret version 或 wishVotes。現版未實作任意無痛輪替。

## 2. 成本與監測

不提供虛構月帳單。先取得日量/尖峰/圖片大小/查詢量與 region，使用官方計價器估算。

- 正常新單現行程式約 10 次文件讀取（完成 request 預讀、runtime 預讀、counter 預讀、交易 request/runtime/counter/product/order/2 rate）及 8 次寫入（order/summary/access/request/counter/product/2 rate）。日初另有初始化讀取、最多 10000 筆 legacy scan 和 counter create；重試會增加讀取/計費，不能只算成功筆數。
- 已完成 idempotent replay 1 次 request 讀，不扣庫存；查單另含 rate read/write + access/order read。狀態 UI 每次讀 1 doc，一分鐘一次且背景不 poll。公用 Wi-Fi 所有客人共用 IP 60/min 限額，應以實際尖峰需求驗收。
- 欄位索引/圖片 Data URL/保存版本影響儲存和寫入成本；`config/firestore.indexes.candidate.json` 只是候選 exemptions，未部署。先匯出現有 indexes 合併，空 composite 清單不可直接覆蓋正式。
- Functions 計費含呼叫/執行資源、冷啟動、網路、build/Artifact Registry；maxInstances 限制不是費用硬上限。minInstances 0 不代表完全免費。
- 分別核對 App Check provider/reCAPTCHA、Secret Manager versions/access、Cloud Logging 保存與量、Staging、備份/PITR/匯出儲存與還原費用；OTP/支付目前未開。
- 專案別設定 50%/80%/100% 預算通知與預測超支，店家決定金額/接收人。alerts-only budget 不會停止服務；官方目前也提供部分 Firebase 服務 spend caps，適用與延遲需管理者核對，Firestore 不可假設涵蓋。不要把自動關 billing 當首選，可能阻斷查單與管理。
- 建立 checkout p95/p99、5xx/timeout、429、transaction abort/retry、記憶體、instances、App Check valid/invalid、Firestore reads/writes、付款/庫存一致性告警。warning 只記 code/duration，不輸出姓名/手機/查詢碼/Secret。告警升級到維護由有權人員操作。

## 3. 獨立 Staging 建立與準備

以下建立/計費/雲端操作都需要店家明確核准，目前尚未執行。

1. 建立獨立 Firebase project，核准 Blaze 與預算；建立獨立 Auth/Firestore/Functions/App Check。DB region 由管理者選定，不可由程式猜測或事後隨意搬移。
2. 註冊兩個靜態 staging 站點的 HTTPS origin；Auth authorized domains 和 reCAPTCHA/App Check 一起核對，正式/測試 tokens 不共用。
3. 建立人工測試管理員與普通帳號；由可信任 Console/AdminSDK 設 `adminUsers/{testUid}.enabled=true`，保留普通帳號拒絕證據；勿公開 UID 清單。
4. 複製 `config/staging.example.json` 到 git-ignored `test-results/staging-config.json`，填真實 public web config/region/location/site key/origins/admin UID。`customerBaseUrl` 填完整測試目錄（HTTPS、末尾 `/`），例如獨立 staging 站的子路徑；分享與 canonical/OG 會指向這個目錄，不指向正式站。範本空值不能啟用，也拒絕重用目前正式 Auth domain/apiKey/appId；所有 web 設定必須在 Console 核對確實屬於 staging，沒有假正式憑證。
5. 對 staging 設穩定 Secret：下列命令會提示輸入，金鑰從安全管理工具提供，不留 shell 歷史。不共用正式金鑰。

```sh
# 以下僅文件範例，先確認 STAGING_PROJECT 是獲授權的獨立 project。
firebase functions:secrets:set WISH_HASH_KEY --project "$STAGING_PROJECT"
# functions/.env.<staging-project-id> 只填 COMMERCE_REGION=<已核對地區>，不填 Secret。
firebase deploy --only functions --project "$STAGING_PROJECT"
firebase deploy --only firestore:rules --project "$STAGING_PROJECT"
ADMIN_WORKSPACE=/Users/chenlilun/.codex/worktrees/commercial-admin/buy node scripts/prepare-staging.js test-results/staging-config.json
```

所有 deploy 都需另外人工授權；程式沒有自動執行 deploy。產物在 `test-results/staging/customer` 與 `admin`，僅供兩個隔離站點發布，不修改原始正式 config。Indexes 要先合併核對，必要時另備 staging firebase config 指向已核准檔案，才用 `firebase deploy --only firestore:indexes --project "$STAGING_PROJECT"`。

6. 維護文檔先設 false。`maintenance-control.js` 預設只印 dry-run；本機需固定 emulator host；雲端僅接受通過驗證的 staging 設定及 `CLOUD_OPERATION_AUTHORIZED=<projectId>`，再帶 `--apply` 才寫，`--open` 才開。正式 project 永遠拒絕此 runner，由核准的可信任管理環境另操作。
7. 人工 fixture 在 `config/staging-fixtures.json`；acceptance runner 自建帶 runId 的人工商品/訂單，沒有搬正式客人。不要以正式備份當 staging fixture。

```sh
# 先在受控 terminal 設短期 tokens，不放 command line / git / 日誌。
# STAGING_APP_CHECK_TOKEN、STAGING_ADMIN_ID_TOKEN、STAGING_ORDINARY_ID_TOKEN
# CLOUD_OPERATION_AUTHORIZED=<已核准的 staging projectId>
node scripts/maintenance-control.js test-results/staging-config.json --open --apply
node scripts/staging-acceptance.js test-results/staging-config.json
# RULES_PROBE_APP_CHECK_TOKEN 與可選 RULES_PROBE_USER_TOKEN 是短期測試 token。
node scripts/probe-security.js test-results/staging-config.json --watch
node scripts/maintenance-control.js test-results/staging-config.json --apply
```

Runner 可產生成本，未授權不執行。HTTP 矩陣每組隔 61s 避免共用 IP 頻率限制；每筆有 60s client timeout，模糊失敗等原函式结束後查 request，不重新建單。保存人工 fixture 供核對，不自動清空計數器/請求/憑證。自動檢查 Auth/admin、有效/缺失/無效 App Check、1/5/10/20/50延遲、一致性、idempotency/查詢碼；其餘故障復原/真機/日常操作仍需驗收。

Staging 證據表需填 project/region/DB location/部署版本、warm/cold、多實例數、各組 p50/p95/p99/max/60s比例、retry/5xx/429、商品sold/訂單/摘要/重複數、回應遺失復原時間、App Check三種請求結果、授權CRUD、設備结果與日志連結。全部目前 PENDING，不能引用本地數據冒充。

## 4. 正式維護時段切換

1. 明確核准兩站版本（本輪尚無提交）、維護窗口與值班/回復責任人；核對 customer 與 admin remote 不混推。先完成 Staging/真機/營運/備份還原驗收。
2. 正式 Console 只讀核對現行 Rules/Indexes/DB location/IAM/App Check/Secret/admin UID；保存發布清單與備份編號。備份須在隔離還原環境驗證 ID、count、金額、庫存与輔助憑證，不只看到匯出成功。
3. 進入維護公告，可信任環境設 acceptingOrders=false。這只限制新版 Functions，**尚不能阻止舊版直接 Firestore 寫入**。
4. 核准後先發布拒絕原始 orders/publicOrders 写入的安全 Rules。舊前後台寫單會失效，這是維護期間必要的安全阻断；不是先讓新 Functions 開單。切勿把 CLI成功當作 hard-stop 生效。
5. 維持至少10分鐘傳播窗口，重複驗證匿名、普通登入、既有 Auth session 与保留旧分頁的拒絕，公開商品正向讀取成功。staging 自動 probe 每15s連續41輪；正式 runner 故意拒絕，正式驗證另需核准的唯讀權限探測及受控 Rules Playground/測試清單。**不在正式 orders 建立試驗訂單**，因此不能聲稱本輪正式寫入拒絕已驗證。
6. 取最後訂單/庫存快照，確認舊在途交易完結与兩次核對穩定；才標示 hard-stop 完成。每日counter初始化不可與舊寫入競爭。若無法確認，繼續停單。
7. 維護下部署已驗收 Functions/設定，核對admin authorize、App Check合法/拒絕、狀態false；發布新後台後客人端，前後台 byte契約一致。GitHub Pages 快取舊分頁仍被Rules/gate擋，不能靠cache版本當安全機制。
8. 必要投影回填需另核准、dry-run/分批/一致性核對；保留原資料。現有 `backfill-emulator.js` 只允許demo，沒有正式迁移授权或runner。查單直接讀原orders白名單，不為缺摘要重新開匿名讀取。
9. 正式只讀核對公開商品、管理員登入和既有訂單/圖片/日期、私密碼核身查詢（須客人資料存取授權）、監測；不建立真客人測試單。任何部分失敗停在維護。
10. 負責人簽核全部門檻後由可信任環境設true，核對狀態API與前後台版本；監控第一批**真實營業訂單**的错误和一致性，不將其冒充測試資料。異常立即false，按下表回復。

官方說明新queries/listeners約可到1分鐘，既有 active listeners完整傳播可到10分鐘。10分鐘是保守等待，不代替操作驗證；既有Session保持開啟，重新發新請求与原listener都記錄，Token失效或App Check缺失導致拒絕需與Rules拒絕區分。

## 5. 回復演練矩陣

以下是待在Staging實際執行的演練程序，不是都已模擬成功。只有本地「舊寫入拒絕、回應遺失復原、查詢碼撤銷、摘要修復」有測試證據。

| 情境 | 偵測/止損 | 安全回復與成功證據 | 是否停單 |
| --- | --- | --- | --- |
| Functions發布失敗 | build/health/Callable 5xx；設false | 留安全Rules，回前一**已驗收安全**Functions；核對request/库存无缺漏 | 是，健康驗收前 |
| Rules已更新前台未更新 | 舊端permission-denied | 維護畫面+發布安全前台；不能還原公開寫入；舊分頁拒絕/新端Staging交易通过 | 是 |
| 舊快取客人分頁 | 直接orders寫失敗/新API維護拒絕 | 引導刷新，Rules永久禁止直接寫；沒有部分訂單/庫存 | 切換期是 |
| 成功但回應遺失 | pending request/客人逾時 | 同requestId/accessToken resolve；唯一原單、stock只增一次；不換請求 | 不必全站停，若大量發生则停 |
| 管理員無法登入 | Auth/authorize失敗 | 核對UID/claim/App Check/IAM；有權環境修復並刷新token；普通帳號仍拒絕 | 是，無店務管理能力 |
| App Check誤擋 | invalid metrics/合法站401 | 維護下修domain/provider/token；不要解除伺服器強制去繞過；合法成功無效拒絕 | 是 |
| 查詢碼無法用 | getOrder拒絕/缺access | 核對request/access hash，核身後重新發碼撤銷旧碼；不開電話公開查單 | 系統性故障是 |
| 摘要同步異常 | orders/publicOrders比對 | adminReconcileOrder讀最新源修摘要，訂單/庫存不重建；版本/金額/狀態一致 | 系統性故障是 |
| Timeout/配額不足 | p95/5xx/429/資源監測 | false並等在途结束，保留pending/request；調配額須成本核准與Staging重測 | 是 |
| 新客人端+舊後台 | byte契約/操作permission-denied | 停單、發布安全後台或回安全維護UI；舊admin raworders永不重新放行 | 是 |

回復後核對變動窗口每筆 request 對應唯一order、orderAccess存在、摘要可修復、商品預留量與未取消訂單一致、付款紀錄/版本/audit連續；備份恢復不得蓋掉新成功訂單，先做隔離還原/差異對照/店家人工簽核。不要清空 `orderRequests/orderAccess/orderCounters`，也不讓舊不安全Rules回來。

## 官方依據（2026-10-13核對）

- [Functions runtime/resources](https://firebase.google.com/docs/functions/manage-functions)
- [Functions locations](https://firebase.google.com/docs/functions/locations)
- [Rules部署傳播](https://firebase.google.com/docs/firestore/security/get-started)
- [App Check reCAPTCHA](https://firebase.google.com/docs/app-check/web/recaptcha-provider)
- [Callable enforcement](https://firebase.google.com/docs/app-check/cloud-functions)
- [Secret與環境](https://firebase.google.com/docs/functions/config-env)
- [Firestore計價](https://firebase.google.com/docs/firestore/pricing)
- [Budget alerts](https://firebase.google.com/docs/projects/billing/budget-alerts)
- [Spend caps適用範圍/延遲](https://firebase.google.com/docs/projects/billing/spend-caps)
