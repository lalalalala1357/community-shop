# rc.3 安全發布與驗收順序

日期：2026-10-13。本文件是待核准程序，不是部署成功或接單授權。正式站/Staging各自授權，不能混用Project或資料。

開始前先依 [V1_RC3_PREREQUISITES.md](V1_RC3_PREREQUISITES.md) 的A01/A02解除盤點UNKNOWN，取得真實ID，再分開核准IAM、付費、資源、Rules/indexes/Functions/網站與測試。專案CLI固定15.33.0；本機gcloud/ADC尚未準備，CLI登入不等於AdminSDK身分。14個Callable與projectWish trigger的資源設定不能混同，須在D03前核准完整15個函式的費用設定。這些必要條件未齊不可執行--apply。

## 實際依賴

客人API依赖createOrder/getOrder/resolveOrderRequest/createWish/voteWish/listPublicWishes及commerceStatus；私密查詢不可退回公開電話。管理API依赖adminAuthorize/adminUpdateOrder/adminCashReport/摘要修復/核身發碼。Functions可信任端繞過Rules以AdminSDK寫交易，但網站任何角色的原始交易寫入永拒。
兩站commerceConfig.enabled控制前端API啟用，不是後端安全鎖。server commerceRuntime/checkout必須嚴格true才接新單，缺失/false/error拒絕；已完成request重送/查單/受控管理可用。AppCheck必须domain/key/provider与正式onCall強制一致；public Firestore enforcement另核對，停用API的產物不保證受AppCheck保護的商品讀取可用。
因此「Functions先於前後台**啟用**」不是「先部署Functions就開單」，也不代表新版Functions可以與不安全旧Rules一起對外接單。

## 獨立 Staging 順序

1. 只讀盤點既有project，選出無正式資料的獨立ID；UNKNOWN未解除不新建。核准Project/Blaze/預算/IAM/location/域名/Secret/人工資料/測試範圍，保存核准人與時間。
2. 建立/核對Firestore/Auth/兩位人工admin/普通帳號/AppCheck/Secret/監測/告警，只在獲准Staging。可信任端設維護false；任何已存在舊直接writer要停止。
3. 保存source規則/indexes/資料快照；部署安全Rules，正負控制/角色/保留舊session與listener10分鐘核對，不能只看CLI成功。再核准合併indexes、等待ready；不拿candidate空表替換現有索引。
4. 維護false時分批部署指定Functions。deploy-staging預設dry-run，--apply只在額外人類授權、project flag/ops/IAM與真實false核對後；不建立資源、不開接單、不自動放寬Rules或回復。
5. 真region/runtime/15個exports/secret/AppCheck/adminAuthorize/普通拒絕/commerceStatus=false/日誌健康全部核對；任何部分成功不算完成，保持維護。
6. 用prepare-staging生成預設enabled=false的隔離customer/admin產物與分享/OG。核對兩站byte契約/sourceDigest/版本與origin；不要修改原始正式config。靜態host發布不由本工具自動執行，需額外核准。
7. Functions/Rules/AppCheck/indexes/監測已驗證、server仍false時，帶已核對ops和--enable-commerce產出交易API啟用版，先後台再前台。確認手機/登入/公開商品与API維護提示、查既有人工單可用、新單拒絕。啟用前端API本身不開server。
8. 另核准後只開隔離測試接單，跑人工API矩陣/收退款/Browser/Rules與弱網/快取/真機/還原演練。沒有使用真顧客資料；API runner只在已開Staging執行，**成功或失敗收尾都關新單**，若關閉失敗立即人工補關。不要拿每次CLI成功解鎖下一步。
9. 汇集全套雲端/裝置/營運/備份/成本證據，簽核Staging GO；再經**獨立正式授權**設計正式維護窗口。未達門檻保持NO-GO。

強制終止程序、斷電或kill可能不走finally，操作者仍須核對server維護狀態並補關；不把runner自動收尾當成唯一安全機制。

## 命令用途

```sh
# 下列只是本地prepare/dry-run。先填真實兩份git-ignored設定。
ADMIN_WORKSPACE=/Users/chenlilun/.codex/worktrees/commercial-admin/buy node scripts/deploy-staging.js test-results/staging-config.json test-results/staging-operations.json functions --prepare
ADMIN_WORKSPACE=/Users/chenlilun/.codex/worktrees/commercial-admin/buy node scripts/prepare-staging.js test-results/staging-config.json
```

真正phase rules/indexes/functions的--apply各需要明確核准；indexes additionally requires已匯出合併/核准JSON。腳本生成的--project/--config/指定filters/--non-interactive，沒有--force或刪除指令。當CLI不能無互動安全完成時停止，不加force硬過。
使用受控terminal的短期ADC與Token，不放command line/Git/文件。CLOUD_OPERATION_AUTHORIZED需正確StagingID，但不是人類授權的替代。

API验收另需STAGING_APP_CHECK_TOKEN、兩個不同真UID的STAGING_ADMIN_ID_TOKEN/STAGING_SECOND_ADMIN_ID_TOKEN、STAGING_ORDINARY_ID_TOKEN；runner會驗token未撤銷/不同UID及兩邊授權。
node scripts/staging-acceptance.js test-results/staging-config.json test-results/staging-operations.json；**本輪未執行此雲端指令**。它需要ops已核准需求/效能/人工寫入/成本，並有真實部署版本。缺資料就拒絕，不擅自接受預設5秒門檻當已核准。
Rules probe另用合法AppCheck與普通既有session，公開商品正向對照避免把token錯誤誤判Rules。管理原始付款拒絕、existing listeners、客人CRUD互動等人工/SDK情境也要填表，REST匿名探測不是完整驗收。

## 正式維護切換（沒有授權，未執行）

1. 先取得營運資訊、真機/Staging/還原/成本/正式UID/IAM/AppCheck/region及兩站已驗證版本，明確核准維護/值班/回復/資料核對。兩站仍有未提交修改，不能把HEAD當成本輪完整版本；記提交或完整artifact hash，推送另核准。
2. 在有權環境只讀核對正式現有Rules/indexes/DB資料型別及備份，所有正式資料存取需另授權；不把正式備份搬Staging。
3. 設新API維護false，發維護公告。這還不能阻止旧版直接Firestore寫入；需要安全Rules拒绝原始orders/publicOrders和其他私人輔助讀寫，永不恢復公開寫權。
4. 保留舊分頁/認證session/listener，確認Rules傳播及拒絕。至少10分鐘保守窗口加實際驗證，不拿等待時間代替證據。正式不建立試驗訂單；正式權限探測另經授權方法。
5. 等舊在途與privileged管理寫入結束、核對兩次最後ID/count/庫存/request/audit稳定；才宣布hard-stop。不能僅靠維護HTML、快取更新或Functions部署成功。新版 transaction會重讀維護，但已有commit的在途回應仍可能稍後到達。
6. 維護下發布已驗收Functions/配置、安全Rules/indexes及新後台/前台；只讀驗健康/真管理授權/查詢與資料契約。AppCheck誤擋修domain/provider/token，不關enforcement繞過。
7. 任何不一致停維護，回安全維護UI或前個已驗證安全Functions；不回rc.2前安全漏洞/不安全Rules，不清counter/request/access/audit，不把舊備份盲蓋成功新單。
8. 簽核全部GO後才由正式可信任環境開true；觀察第一批真實營業單，不能把它冒充測試。發現重複/錯額/越權/收退款異常立即false與事故處理。

目前工具刻意拒绝正式project，不提供正式自動deploy/open/restore捷徑。正式流程後續必須另核准，不能只替換projectId繞防呆。

## 回復與簽核證據

保存Project/region/location、customer/admin commit與artifact hash、Functions/rules/index版本、AppCheck/domain、Secret版本reference（不記內容）、維護變更/IAM責任、測試runId、成本/日誌/真機/還原操作與簽核。
Functions故障即使狀態API讀不到，也不能假顯示可以下單；維護module與API已有fail-closed。閉店false無法寫入時由有權管理者修IAM/服務，不能放寬Rules讓客人直接寫來繞過。
Cloud runner/API矩陣成功只表示已自動涵蓋的情境通過，report保留manual/cold/multi-instance/read/write/cost PENDING，fullReleaseGo=false；所有证據齊全才人工簽核。**本輪正式NO-GO、Staging驗收PENDING。**

官方依據：[Functions部署及資源](https://firebase.google.com/docs/functions/manage-functions)、[AppCheck強制](https://firebase.google.com/docs/app-check/cloud-functions)、[匯入行為/費用](https://firebase.google.com/docs/firestore/manage-data/export-import)。
