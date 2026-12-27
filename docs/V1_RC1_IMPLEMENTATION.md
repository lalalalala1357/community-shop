# 社區團購站 v1.0-rc.1 實作紀錄

rc.2 已沿用此架構補上正式到店付現/原子取貨/人工全額退款；最新檔案/欄位/相容與72項結果見 `V1_RC2_CASH_PAYMENT.md`、`V1_RC2_TEST_PLAN.md`。此文件保留 rc.1 歷史證據，不重算其測試與效能數字。

日期：2026-10-13。實際修改本地程式；未推送、部署、建立雲端資源或存取正式客人資料。

## 基準與保留事項

- 客人目錄 `/Users/chenlilun/Documents/buy`：`customer-site`，HEAD `a5afc53`。
- 獨立後台 `/Users/chenlilun/.codex/worktrees/commercial-admin/buy`：detached HEAD `f20265b`。
- 兩個目錄沿用已有未提交修改；沒有 reset、checkout 覆蓋或刪除舊資料。
- 客人 remote `customer` 與後台 remote `origin` 仍是不同 repo；未 fetch/push。本輪以實際本地基準開發。
- 先重跑原 10 單元、18 整合、3 Callable 及既有瀏覽器回歸，全數通過。50 筆原整合交易為 139.06 秒。

## 實際修改

| 工作包 | 程式 | 結果 |
| --- | --- | --- |
| 可重現量測 | `scripts/benchmark-checkout.js`、`docs/evidence/checkout-*.json` | 每筆延遲、分位數、超過 60 秒比例、交易嘗試與資料一致性；保留完整人工請求量測記錄，不含查詢碼 |
| 熱點競爭 | `functions/src/checkout-queue.js`、`commerce.js` | 同一 process/Firestore client 的每日下單 FIFO，最多 100 個待處理；失敗也釋放，不是分散式鎖 |
| 維護閘門 | `commerce.js`、`index.js`、Rules | `commerceRuntime/checkout.acceptingOrders` 只有嚴格 `true` 才接單；預檢與交易內重讀；缺失/錯誤拒絕；舊直接寫入永遠禁止 |
| 維護 UI | 前後台 `js/ui/commerce-status.js`、app 入口 | 公開 API 只回傳 boolean，客人顯示停單、停用新單按鈕；管理員仍看得到狀態；每分鐘/回到頁面刷新 |
| 部署參數 | `functions/src/index.js` | Node 22/第 2 代；region 改為必填 `COMMERCE_REGION`，不猜正式位置；記憶體/CPU/併發/上限明確；錯誤日誌只含 code/duration |
| 商品安全 | Rules、後台 app | 價格/庫存型別與限量不能低於已預留量；編輯既有商品不再送舊 `soldCount`，避免與新訂單衝突 |
| 營運輸出 | `js/services/csv-core.js`、後台 app | CSV 中不可信公式前綴中和；採購文字 HTML escaping；舊 Timestamp 商品日期可編輯 |
| Staging 工具 | `config/`、`scripts/prepare-staging.js`、`staging-acceptance.js` | 空白設定範本、人工 fixture、隔離靜態 bundle；真實 Callable 矩陣 runner，有專案/授權/Token 防呆，未執行雲端驗收 |
| 切換驗證 | `scripts/probe-security.js`、`maintenance-control.js` | 預設 dry-run 的受控維護操作，固定 demo 或獨立 staging；Rules 正向控制與拒絕探測，可連續 10 分鐘；禁止正式 project |
| 回歸 | `tests/unit/`、`integration/commerce.test.js`、`callable/api.test.js`、`browser/rc1-flows.js` | 維護、角色隔離、跨服務交易、憑證撤銷、CSV 與管理日常操作驗證 |
| 手機操作列 | `js/ui/product-actions.js`、CSS | 將三個按鈕從卡片 sticky 移到手機獨立固定層，ResizeObserver 底部留白；桌面還原原位置，保留事件 |
| 載入競爭 | 後台商品/公告 HTML、app | 新增按鈕等授權與列表初始化完成才啟用，避免早點擊無反應 |
| Staging 連結隔離 | 前後台 app、設定驗證/產物工具 | 分享/商品連結與 HTML canonical/OG 使用測試目錄；拒絕重用正式 Auth domain/apiKey/appId |

## 效能分析與範圍

基準矩陣 50 筆：P50 49.97 秒、P95 56.74 秒、P99/最慢 61.35 秒；98% 在 60 秒內完成，494 次 callback 嘗試，394 次重試。
原本 50 筆同時初始化 counter，也同時鎖相同每日 counter、商品與部分 Rate Limit 文件。主要成本是競爭與 SDK 重試等待，不是 UI 渲染。

FIFO 只減少單 process 競爭；Firestore 原子交易、counter、request、庫存及摘要仍完整保留。沒有改成先扣庫存後補訂單，沒有非原子的流水號區塊預留。日初掃描仍安全兼容舊編號，最多 10000 筆；佇列後通常只需一次初始化。
佇列滿回 `unavailable`，客戶端會保留原 pending 請求，避免另一分頁/執行個體可能已成功時丟失查詢憑證；這與明確未建立新單的業務頻率上限 `resource-exhausted` 分開。
完成的 idempotent 重送直接讀既有 request，維護期间仍可取得原單。新單交易內再次讀維護設定、商品與庫存，截止時間以當次交易驗證時間判定。

多 Functions 執行個體仍會競爭同一每日文件，嚴格四位流水號每天最多 9999，不能橫向分片又保持原語意。跨 process 壓力與雲端冷啟動、區域網路延遲仍是 Staging 必驗項；未宣稱正式效能 PASS。

## 資料契約

原 collections、ID、金額與訂單流程不變。只新增私人 `commerceRuntime/checkout`，格式 `{acceptingOrders: boolean, updatedAt?: Timestamp}`。前端、一般登入與管理員 SDK 均禁止直接讀寫此設定；只能可信任 ADC/IAM 環境控制，網站没有開關按鈕。
API 新增 `commerceStatus -> {acceptingOrders: boolean}`，不公開內部設定或管理員名單。
維護只限制新訂單，並非全站停寫：既有查詢、已完成重送、授權改單/收款/取貨、商品/公告/許願管理仍可操作。若要連許願都停寫，需另外明確定義營運需求。
UI 狀態不是安全邊界：舊 UI 或手動 Callable 仍會被伺服器 gate 拒絕；舊 Firestore 寫入被 Rules 永久拒絕。

## 尚未解決

正式 Rules/DB region/Indexes/IAM 未讀取；App Check、Secret、Staging 與真機沒有正式設定或驗收。原本 OTP 關閉、完整部分付款/退款帳本、圖片 Storage 遷移、本機憑證清除 UI 仍是後續項，不冒充完成。
Indexes 只提供經本地查詢核對的 candidate，不放進預設部署設定；正式 composite indexes 必須先匯出合併，不可用空清單覆蓋。
正式站目前是否仍有旧 Rules 漏洞未知，這份本地測試不能證明正式站安全。
