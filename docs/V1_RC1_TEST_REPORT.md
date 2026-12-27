# v1.0-rc.1 測試報告

本報告是 rc.1 歷史基準；rc.2 重跑原45項並新增27項，72/72 PASS。最新 Browser/付款驗收與未驗證範圍見 `V1_RC2_TEST_PLAN.md`，不以新結果覆寫此處效能證據。

日期：2026-10-13。僅本地 demo 測試，沒有正式客人資料或雲端測試結果。

## 執行環境與基準

- macOS darwin arm64、Apple M1；Node v22.23.3、Java 21；Chrome headless/Playwright。CLI語法/單元也在系統Node 24跑過，Emulator驗收使用22。
- 固定 `demo-community-shop`，Firestore `127.0.0.1:8088`、Auth `127.0.0.1:9098`、Functions `127.0.0.1:5008`。
- 隔離 Chrome context、台灣時區、人工商品/客人，阻擋正式 Firestore/Auth HTTP 請求，臨時 server/browser/emulators 在 finally 結束。
- 原31項重跑：10單元、18整合、3Callable 全PASS；既有瀏覽器與24尺寸組合PASS。原50筆整合為139.06s，整合總155.81s。

## 本輪結果

| 指令 | 結果 |
| --- | --- |
| `npm test` | 17/17 PASS，含7項新增單元 |
| `npm run check` | PASS，JS語法全檢查 |
| `npm run test:integration` | 24/24 PASS，含6項新增；完整整合輪約14.16–20.39s |
| `npm run test:callable` | 4/4 PASS，含1項維護Callable新增 |
| `ADMIN_WORKSPACE=/Users/chenlilun/.codex/worktrees/commercial-admin/buy npm run test:browser` | 完整操作/24尺寸回歸；最終手機遮擋增強驗證見下方 |
| 相同ADMIN_WORKSPACE + `node scripts/check-contracts.js` | PASS，前後台Rules/Firebase/配置/API/憑證/維護UI/CSV byte契約 |
| `npm run test:release` | PASS，最終核心矩陣、匿名REST11項拒絕+公開商品正向、維護dry-run/關閉寫入 |
| 前後台 `git diff --check` | PASS |

Node自動測試合計45項：原31全部保留通過，新增14項。瀏覽器操作runner/尺寸及benchmark不灌入45項計數。

新增測試：FIFO順序/失敗釋放/上限、CSV公式防護、Staging設定/誤用正式Auth拒絕、無授權runner拒絕、維護缺失/false/非boolean、已完成重送/查詢與admin維護可用、transaction內再次拒絕、3種角色全部辅助資料/付款保护、維護CRUD/價格庫存型別、5個獨立未排隊服務的交易唯一性、憑證輪替撤销与白名單、真實Callable維護503。

## 效能矩陣

原始記錄：`docs/evidence/checkout-baseline.json`、`checkout-rc1.json`，含每筆延遲，不含access token/聯絡資料。
計時為createCommerce核心服務入口到返回，包含FIFO等待、所有讀寫与日初初始化；warm Admin SDK，第一組含首次連線，**沒有HTTP/AppCheck/雲端冷啟動**。每組清空的僅是固定demo Emulator，建同一限量100/價格13/一份商品，不同人工手機/IP；每組都重新測日初counter。
nearest-rank p50/p95/p99，小樣本p99常等於max。重試=transaction callback嘗試數減runTransaction呼叫數，含bootstrap/主交易；不等於所有後端RPC重試或SDK內部衝突總數。

### 改善前（秒）

| 並行 | 成功/失敗 | P50 | P95 | P99/Max | ≤60s | >60s | tx呼叫/嘗試/重試 | 總耗時 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 1/0 | .147 | .147 | .147 | 100% | 0% | 2/2/0 | .147 |
| 5 | 5/0 | 3.079 | 3.545 | 3.545 | 100% | 0% | 10/15/5 | 3.545 |
| 10 | 10/0 | 6.297 | 6.916 | 6.916 | 100% | 0% | 20/38/18 | 6.917 |
| 20 | 20/0 | 5.953 | 15.411 | 15.458 | 100% | 0% | 40/85/45 | 15.460 |
| 50 | 50/0 | 49.975 | 56.739 | 61.355 | 98% | 2% | 100/494/394 | 61.361 |

### 改善後最終輪（秒）

| 並行 | 成功/失敗 | P50 | P95 | P99/Max | ≤60s | >60s | tx呼叫/嘗試/重試 | 總耗時 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 1/0 | .152 | .152 | .152 | 100% | 0% | 2/2/0 | .152 |
| 5 | 5/0 | .132 | .203 | .203 | 100% | 0% | 6/6/0 | .203 |
| 10 | 10/0 | .162 | .298 | .298 | 100% | 0% | 11/11/0 | .298 |
| 20 | 20/0 | .284 | .519 | .544 | 100% | 0% | 21/21/0 | .545 |
| 50 | 50/0 | .601 | 1.110 | 1.152 | 100% | 0% | 51/51/0 | 1.155 |

每組orders/sold/summary恰為1/5/10/20/50，ID無重複，金额13，全部integrity=true，Functions業務核心錯誤列表皆空。
本地沒有60秒abort，所以「>60s」是超過客戶deadline的觀測比例，不是假稱實際HTTP逾時率。新Staging runner才有60秒HTTP限制；其結果尚未取得。
不同測試輪會波動：既有未優化50整合139s、獨立基準矩陣61s；不能拿兩種不同熱機狀態的總時間當顧客SLA。改善後第一輪50最慢1.25s，最終1.15s，這只證明同process競爭減少，多實例雲端未PASS。

## 瀏覽器涵蓋

客人：真實兩步預訂/金額/私密碼、查詢、錯码、已成功但回應遺失且售完時復原、商品搜尋/分類/全部排序選項、分享URL、許願+1、店家頁與尺寸導覽。
管理：登入Dashboard、商品圖片上傳/新增/價格/上下架、編輯開著時有新單不覆寫soldCount、改單/取消、人工收款快照、摘要修復、搜尋/排序/品項/批次可取貨/現場取貨、採購清單、實際CSV download及公式中和、公告建立、許願採納及轉商品關聯、舊資料XSS防護。
390×844、360×800、820×1180、1365×900，各6頁共24組；不是實體設備或Safari引擎。截圖在git-ignored `test-results/`；截圖禁用有限動畫，避免把Fade In中途的淡色畫面當成最後呈現。

回歸過程真實修復：商品重繪移除維護banner、手機卡片sticky操作列离開可視範圍、後台授權尚未完成時新增按鈕無事件。測試程式另修正錯碼應使用`#key=`及跨頁回歸的舊fixture定位；没有刪除原預期或放寬安全/一致性驗證。
手機推薦區新增hit-test：三個按鈕中心 `elementFromPoint` 必須命中本身/子元素，另保存viewport截圖；開預訂Modal後關閉/送出按鈕也不能被固定列蓋住。最終回歸通過，手機操作列截圖已目視核對。

## 明確未執行

- 真實Staging/正式Functions、App Check簽章/域名、Secret/IAM、多雲端實例壓力及配額。
- 正式Rules/Indexes匯出、Rules真實傳播10分鐘、既有Session/listener雲端驗證；local REST probe只有匿名一輪，普通/管理角色由24項Rules測試驗證，不冒充cloud session測試。
- 真機Safari/Android/iPad、桌面Safari，SMS/支付及正式核身發碼流程。
- 備份隔離還原、10種Staging發布故障演練与正式監測。程序已備，結果PENDING。
- Staging部署runner沒有雲端dry-run或真實測試；已做語法/拒絕未授權guard單元，不把它標示完整雲端工具验收PASS。
