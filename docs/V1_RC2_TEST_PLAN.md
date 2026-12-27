# v1.0-rc.2 測試計畫與結果

日期：2026-10-13。所有交易測試只用人工 fixture 與 demo-community-shop Emulator；沒有正式 Firebase、客人資料、雲端部署。

## 環境與重跑

macOS arm64；Emulator Node 22.23.3 / Java 21；單元/語法 Node 24；Playwright / Chrome headless，台灣時區。
固定 Firestore 127.0.0.1:8088、Auth 127.0.0.1:9098、Functions 127.0.0.1:5008。
瀏覽器阻擋正式 Firestore/Auth/Functions HTTP，僅 loopback emulator=1 操作。各 suite 依序跑，避免固定 port 衝突，測試 server/browser/emulators 全部結束後關閉。

```sh
npm test
npm run check
npm run test:integration
npm run test:callable
ADMIN_WORKSPACE=/Users/chenlilun/.codex/worktrees/commercial-admin/buy npm run test:browser
ADMIN_WORKSPACE=/Users/chenlilun/.codex/worktrees/commercial-admin/buy node scripts/check-contracts.js
git diff --check
git -C /Users/chenlilun/.codex/worktrees/commercial-admin/buy diff --check
```

Emulator 指令先讓 PATH 指向 Node22，JAVA_HOME 指向 Java21。測試清空的只有固定 demo，不接受正式 project。

## 最終結果

| 驗證 | 原有 | 新增 | 結果 |
| --- | --- | --- | --- |
| 單元 | 17 | 5 | 22/22 PASS |
| Rules/交易 | 24 | 18 | 42/42 PASS，約25.80秒 |
| 真實 Callable/Auth | 4 | 4 | 8/8 PASS，約5.75秒 |
| JS 語法及管理 app/cash 模組 | 保留 | 增強 | PASS |
| 共用契約 | 保留 | payment-core 三份 byte 相等 | PASS |
| rc.1 + rc.2 完整 Browser 操作 | 保留 | 現金/退款/回應遺失 | 最終重跑 PASS |
| 頁面/收款視窗尺寸 | 24 | 4 | 28組 PASS，含命中/溢出檢查 |
| 兩站 diff whitespace | 保留 | 保留 | PASS |

原45項在修改前先重跑全PASS，最終 **72項（原45 + 新27）**。沒有刪除原測試/安全斷言；原獨立收款 fixture 改成已確認現金，瀏覽器增加實收確認對話處理。Browser/尺寸不灌入72項。

## 需求覆蓋

| 情境 | 證據 |
| --- | --- |
| 新單未付現金，客戶偽造收款無效 | cash.test + Callable + 成功頁 |
| 200/500 找零300，paidAmount200，小數整數分位 | payment.test + cash.test + UI |
| 不足、未確認、負數、字串、過多小數拒絕 | payment.test + cash.test + UI 禁用 |
| 可信任金額重讀，存檔總額矛盾拒絕 | cash.test |
| 收款/取貨/摘要/audit 原子性及寫入失敗回滾 | cash.test 真交易 + summary write 故障注入 |
| 連點/五次同請求、雙管理員、舊版本 | cash.test，僅1 payment |
| 取消/已取貨/已付拒絕，不再次扣庫存 | cash.test + Callable |
| 一般編輯不可未付取貨，獨立收款/取貨維持 | cash.test + rc1 browser |
| 未付取消回補且無refund | cash.test |
| 已付取消需退款，含同時帶回原已收款 | cash.test + Callable + rc2 browser |
| 一般編輯偽造已退款、退款額/未確認退現拒絕 | cash.test + Callable |
| 全額退現保留原收款，同請求/雙人僅一次 | cash.test + Callable + rc2 browser |
| 台灣付款日非建立日，gross保留、退款分開 | payment.test + cash.test + Callable + Dashboard |
| 舊單未記錄，既有矛盾收退款證據防重複 | payment.test + cash.test |
| 已付金額/方式/時間/數量不可覆寫，備註可改 | cash.test + paid note browser |
| 客人和後台一致，管理員/現金交付/找零不公開 | cash.test + Callable + 私密碼 browser |
| 未授權收款/退款/報表，原SDK角色寫付款拒絕 | cash.test + 原 Rules + Callable |
| commit後丟失回應，相同ID/金額安全重試 | rc2 browser 真正 fetch後abort，1 receipt/1 reservation |

原回歸仍涵蓋下單/流水號/限量/價格/查詢碼撤銷、維護、商品圖片CRUD/stale editor、訂單改單取消/搜尋排序/CSV/採購/批次取貨、公告、許願建立投票採納轉商品、舊XSS、手機三按鈕遮擋。

## 視覺與未驗證範圍

390×844、360×800、820×1180、1365×900；收款按鈕 elementFromPoint 命中、無水平溢出。iPhone/iPad 截圖目視核對。
人工截圖位於 git-ignored test-results/rc2-cash-{iphone,android,ipad,desktop}.png，停止動畫後擷取，不含真實資料。
這是 Chromium viewport，**不是 Safari/iPhone/Android/iPad 真機驗收**。

未執行：真實 Staging build/多實例/region/報表成本、App Check真憑證/UID/IAM撤權；真機鍵盤弱網與店員實體現金交付；雲端切換/備份還原/回復演練；真實取消/退貨/退款核准政策。
rc.2 沒重跑 rc.1 效能 benchmark 或雲端 Staging runner，歷史證據保留；72項不能替代效能/正式發布驗收。
沒有push、正式網站/Functions/Rules部署、正式資料讀寫或付費資源。本地通過不解除正式NO-GO。
