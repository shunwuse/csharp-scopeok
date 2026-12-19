# ScopeOK 改稿確認單

固定報價的設計師貼上已去識別的客戶需求，核對分類及金額，建立一份供客戶逐項選取的確認單。範例為日和食堂菜單第 2 稿，還有一輪修改。所有名稱、金額和訊息均為虛構。

## 在本機執行

需要 .NET 10 SDK。第一次還原套件需連線至 NuGet，運作時不需模型金鑰、LINE 帳號或外部服務。於含 `csharp-scopeok.csproj` 的 `csharp-scopeok/` 目錄執行以下指令。

```sh
dotnet restore --locked-mode
dotnet run --no-restore --no-launch-profile --urls http://127.0.0.1:5179
```

開啟 [本機展示](http://127.0.0.1:5179/)。服務只供本機試用，請勿公開部署。資料庫預設為 data/scopeok.sqlite，可用 SCOPEOK_DB 指定獨立測試路徑。新範例會建立新專案，原始資料仍保存在本機。分頁重整可讀回已發布版本，關閉分頁後可能失去存取能力。草稿不會自動儲存。

## 後端快速驗收

另開終端機，進入同一目錄。兩支腳本使用 Node.js 20 以上內建的 fetch 和 assert，無須安裝 npm 套件。請保持服務在本機 5179 埠。每次執行都會建立新的虛構案件。短時間多次重跑可能觸發每分鐘 240 次請求的共用限制。

```sh
node tests/demo.mjs
node tests/api.mjs
```

[demo.mjs](tests/demo.mjs) 依序列出操作、HTTP 狀態與計價，模擬設計師已核對分類並設定加購價。[api.mjs](tests/api.mjs) 涵蓋八組選取方式、分類、退回、重發、跨案權限和併發。兩支腳本都能獨立執行，遇到不符合預期的結果會以非零狀態結束。

### 驗收紀錄

2026-12-20 以 .NET SDK 10.0.405、Node.js 24.11.1 和空白 SQLite 資料庫驗收。隔離測試時僅替換本機連接埠。

| 操作步驟 | 預期 | 實測 |
| --- | --- | --- |
| demo 先全選，再取消限動，保留兩項調整及一項必做補正 | 試算從 800 元變成 0 元，正式確認前還有 1 輪 | 兩次試算均回 200，查詢餘額仍為 1 |
| demo 用設計師憑證嘗試確認 | 拒絕代客確認，狀態不變 | 403 FORBIDDEN，查詢仍為 pending |
| demo 由客戶確認，再以相同項目重送，最後嘗試改選 | 只扣 1 輪，改選遭拒 | 201、200 取得相同紀錄，409 ALREADY_DECIDED，剩 0 輪且加收 0 元 |
| api 以其他專案的兩種角色憑證讀取本案 | 拒絕讀取，不回傳專案內容 | 兩次皆為 404 NOT_FOUND |
| api 在確認請求中多送 feeTwd，或重發後以舊版本確認 | 拒絕自行指定價格及過期版本 | 分別為 400 INVALID_BODY、409 STALE_VERSION |
| api 同時送出兩次相同確認，另測確認與改版競爭 | 相同確認只寫一次，兩種互斥操作只允許其一成功 | 八組皆為 201 與 200，改版競爭為 201 與 409 |

## 選用的操作頁

1. 在設計師頁使用預載訊息，按「拆項並建議分類」。預期公休日是免費補正，照片與底色是方案內修改，限動版是額外加購。每一項均可更正。輸入加購價 800 元，勾選已核對，建立確認單與回覆。
2. 可以複製回覆到剪貼簿，系統不會傳送訊息。按「體驗客戶確認」。補正已列入，其他均未選。勾選兩項調整和加購，應顯示加收 800 元、剩餘零輪。取消加購，應顯示加收 0 元，仍只扣一輪。
3. 核對並確認，結果應將限動版列為本次不做。切回設計師或重新整理，摘要不變。
4. 點「新範例」再次開單，在客戶端選「退回討論」。設計師改價至 600 元並重發，原單不能再確認。也可把訊息改成「圖片放大，限動版先不要做」。後者應標為待判斷，請移除或明確分類後再送出。

展示分頁刻意同時持有雙方的操作權限。「複製本機客戶連結」可貼入同一台電腦的無痕視窗，該視窗只有客戶權限。連結指向該專案目前的版本，持有人可以代表客戶操作，勿外傳。確認時另驗版本。沒有真實帳號、寄送、簽章或金流功能。

## API 與資料設計

所有 POST 使用 application/json。POST /api/projects 送空物件即可建立虛構專案，回傳 project、designer 和 customer。後續在 Authorization 標頭使用對應角色的 Bearer 憑證。請勿記錄或提交建立專案的完整回應。範例可讀 [tests/api.mjs](tests/api.mjs)。

| 方法 | /api/projects/{id} 後的路徑 | 角色與內容 |
| --- | --- | --- |
| GET | 空 | 雙方讀取目前專案、確認單及確認結果 |
| POST | /suggest | 設計師送 message，取得 source、label、kind、note。建議不含價格 |
| POST | /sheets | 設計師送 baseVersion、reviewed 和 items，逐項含 label、kind、feeTwd。首次版本基準為 0 |
| POST | /preview | 客戶送 version 及 selectedIds，回傳本次包含、排除、費用及剩餘輪次 |
| POST | /return | 客戶送 version、reason，退回討論 |
| POST | /confirm | 客戶送 version、selectedIds，伺服器重算並鎖定結果 |

### 請求與回應範例

首次發單使用 `baseVersion: 0`。發單回傳 201，從 `current.items` 取得各項的實際 ID。每張單最多 10 項，名稱須唯一且不超過 60 字。補正與方案內項目費用為 0，加購為 1～999999 元整數。待判斷項目須經設計師處理。

```json
{
  "baseVersion": 0, "reviewed": true,
  "items": [
    {"label":"更正公休日","kind":"fix","feeTwd":0},
    {"label":"放大招牌菜","kind":"round","feeTwd":0},
    {"label":"底色改米白","kind":"round","feeTwd":0},
    {"label":"IG 限動","kind":"extra","feeTwd":800}
  ]
}
```

試算和確認共用相同的請求格式。下例只做免費補正，毋須列出補正 ID。若要加選，將目前版本的可選 ID 放進陣列。試算回 200，確認首次成功回 201，於 `current.record` 保存選項、報價和時間。

```json
{"version":1,"selectedIds":[]}
```

上述試算的回應如下。

```json
{
  "included":["更正公休日"],
  "excluded":["放大招牌菜","底色改米白","IG 限動"],
  "feeTwd":0,"roundsUsed":0,"roundsAfter":1,"canConfirm":true
}
```

退回使用 `{"version":1,"reason":"請核對限動報價"}`，回 200 並轉為 returned。設計師以目前版號重發後，上一版的確認會收到 HTTP 409 與 `{"code":"STALE_VERSION"}`，應重新查詢最新內容。其他業務錯誤也以 code 辨識。限流回 429，應稍後重試。

### 儲存與維護

| 資料表 | 欄位與關聯 |
| --- | --- |
| Projects | Id 為專案主鍵。Designer 和 Customer 保存各自的憑證雜湊。Data 為 JSON，包含剩餘輪次、當前版本、項目及確認結果。 |
| PreviousSheets | ProjectId 參照 Projects.Id，與 Version 組成複合主鍵。每次重發在同一交易中保存前一版的 Data，一個專案可有多個舊版本。 |

專案從無確認單進入 pending，可退回再發或直接重發。確認後狀態為 done，不能改寫。每案從一輪開始且只接受一次最終確認。每單最多十項，採整份讀寫以減少跨表更新。若要跨案分析，再將確認單與項目拆表。更動計價時，先修改 Domain.cs 的 Preview，再以八組選項比對試算與確認結果。更動儲存格式時，須考慮既有 JSON 的相容性。

### 實作邊界

- [Suggestions.cs](Suggestions.cs) 先按中文標點與連接詞切句，使用本機字元一至三元組 TF-IDF 和最近鄰分類器，依內附合成例句建議 fix、round、extra。低相似度、分類接近或命中部分否定句時輸出 review。無雲端推論或大語言模型。缺標點、語意跨句、行話和否定句仍可能判錯，請核對原文。系統不會自行推定合約價格。回覆採固定範本。
- [Domain.cs](Domain.cs) 管理狀態、選擇、金額和額度。fix 必選且免費，round 任意多項共扣一輪，extra 各自計價不扣輪次。每個專案限一筆最終確認。
- [ProjectStore.cs](ProjectStore.cs) 使用 Microsoft.Data.Sqlite 參數化查詢。Projects 以 Id 為主鍵，保存兩個角色的隨機憑證雜湊、額度及當前單據 JSON。重發時將舊單存入 PreviousSheets，專案和版本構成複合主鍵。寫入以 SQLite 立即交易序列化，適合單機展示。
- [Program.cs](Program.cs) 限制主機、請求大小、未知 JSON 欄位和請求頻率。未授權 401、身分不符 403、無關案件 404、無效資料 400、狀態衝突 409。前端只以文字顯示使用者內容。
- wwwroot 是同源靜態操作頁。提示訊息只供本機分析，發布後的項目和退回理由會保存，可能含原訊息文字。請只用虛構資料。正式上線前還需身分驗證、撤銷與到期、留存管理及多案管理。

使用 Codex 協助產品設計、建立合成資料、實作及測試。範例通過只能代表這些輸入的行為，尚未量測真實訊息分類準確率或市場效果。
