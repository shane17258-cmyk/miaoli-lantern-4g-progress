# 苗栗燈會｜基地台部署監控

以地圖為核心的站台進度管理頁面。資料存放在 Supabase（PostgreSQL + Storage），可在網頁上直接新增／編輯站台、更新四項進度、上傳現場照片，其他裝置會即時看到變更。Excel 保留為備份與一次性匯入工具。

- 線上瀏覽：<https://shane17258-cmyk.github.io/miaoli-lantern-4g-progress/>
- 後端：Supabase（免費方案即可）
- 前端：Leaflet 地圖 + SheetJS Excel 讀寫，部署在 GitHub Pages
- 設定步驟：見 [`SETUP-SUPABASE.md`](SETUP-SUPABASE.md)

## 功能

- **地圖監控**：站台釘選、扇形涵蓋圖層、依負責人／RAN／樣式／電力／開台狀態著色。
- **站台清單**：搜尋、下拉篩選、進度條與平均進度，點選開啟詳情。
- **站台詳情**：電力／光纖／工程／開台四項進度與備註、4G/5G 組態、RU 設備清單、現場照片相簿。備註以資料庫內容優先，未填寫時依「選單」分頁自動顯示百分比對照文字。
- **總覽儀表板**：站台數、已開台、開台完成率、待開台、各階段完成率（完成站數／總站數，小數 1 位）、負責人工作量、開台分布與待開台焦點。開啟網站預設顯示總覽。
- **網頁編修**：新增／編輯站台與扇形，修改進度、備註、組態、設備列與扇形方位／寬度／半徑；儲存即寫入資料庫。刪除站台僅限管理員。
- **照片上傳**：每個站台最多 8 張，瀏覽器自動壓縮長邊至 1600px 後上傳 Supabase Storage，詳情頁可點擊放大。
- **權限控管**：任何人可瀏覽；登入帳號後才能編輯站台、設備、照片與扇形。刪除站台與 Excel 匯入僅限管理員。
- **即時更新**：其他裝置儲存後，透過 Realtime 自動刷新。
- **Excel**：可匯出目前資料備份；匯入資料庫僅限管理員。
- **響應式版面**：手機為地圖＋底部清單雙區，平板與橫向手機改為地圖＋側欄並排；表單在手機全螢幕顯示，設備清單於窄版自動改為兩列。
- **PWA**：可加入手機主畫面，以全螢幕 App 模式開啟；Service Worker 會快取 App 殼層與最近資料，離線時仍可瀏覽。

## 資料流

```
瀏覽器 ──登入（Supabase Auth）──┐
   │                             │
   ├── 讀取站台／扇形／設備 ◄────┤ Supabase PostgreSQL
   ├── 儲存變更 ────────────────►│
   └── 上傳照片 ────────────────►┘ Supabase Storage（site-photos，公開讀取）

Excel 匯出 ◄── 目前資料      Excel 匯入 ──► 覆蓋資料庫（需管理員）
```

- 未設定 `supabase-config.js` 時，網站會退回原本的唯讀 Excel 模式（讀取 `site.xlsx`／`data.js`）。
- 資料庫連線失敗時同樣顯示唯讀備援資料，不會讓使用者誤以為已儲存。

## 檔案結構

```
index.html                 頁面結構
site.css                   版面與手機版樣式
site.js                    地圖、編輯、照片、Excel 邏輯
db.js                      Supabase 資料層（讀寫、登入、Storage、Realtime）
supabase-config.js         Supabase URL / anon key 設定（需填寫）
supabase/schema.sql        建表、權限、Storage bucket、Realtime
supabase/seed.sql          由 site.xlsx 產生的初始資料
tools/xlsx_to_sql.py       site.xlsx → seed.sql
tools/xlsx_to_js.py        site.xlsx → data.js（離線備援）
data.js                    離線備援資料
site.xlsx                  Excel 備份／匯入來源
vendor/leaflet/            Leaflet 1.9.4
vendor/xlsx/               SheetJS 0.18.5
vendor/supabase/           supabase-js 2.120.0
.github/workflows/pages.yml GitHub Pages 部署流程
```

`app.js`、`styles.css` 是舊版儀表板檔案，目前未被引用。

## 本機預覽

```powershell
python -m http.server 8000
```

開啟 <http://localhost:8000/>。

## Excel 格式

匯入檔案至少包含三個工作表（欄位名稱保持一致）：

| 工作表 | 欄位 |
| --- | --- |
| `扇形規劃` | `name`, `lat`, `lon`, `radius_m`, `center_azimuth`, `beamwidth`, `type` |
| `臨時台進度` | `RAN`, `name`, `style`, `現場圖片`, `lat`, `lng`, `owner`, `powerProgress`, `powerNote`, `fiberProgress`, `fiberNote`, `engProgress`, `engNote`, `onAirProgress`, `onAirNote`, `config_4G`, `config_5G`, `RU_4G`, `RU_5G`, `power`, `power_4G`, `power_5G`, `sys_4G`, `sys_5G` |
| `設備` | `站台名稱`, `設備類型`, `設備`, `序號`, `數量` |
| `選單`（可省略） | `電力`, `光纖`, `工程`, `開台`, `進度`（同時作為網站備註自動對照與 Excel 下拉選單） |

舊版 `設備序號與數量`（`站台名稱`, `項目`, `序號`, `數量`）仍可匯入，系統會自動轉成新格式。

匯入會以檔案內容取代資料庫中的站台、扇形與設備；同名站台的照片會保留。匯出的 Excel 會使用新的 `設備` 與 `選單` 工作表格式。

## 多帳號與權限

- **一般使用者**：建立帳號後即可登入，可新增／編輯站台、設備、照片與扇形。
- **管理員**：額外可刪除站台、從 Excel 匯入資料庫。
- 在 Supabase **Authentication → Users → Add user** 建立帳號，勾選 **Auto Confirm User**。
- 建議關閉公開註冊：**Authentication → Sign In / Providers → Email → Allow new users to sign up** 關閉。
- 將帳號設為管理員（Supabase SQL Editor）：

```sql
update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
  || jsonb_build_object('role', 'admin'),
  updated_at = now()
where lower(email) = lower('管理員@example.com');
```

- 修改角色後請**登出再登入**，新的 `app_metadata.role` 才會寫進 JWT。
- 沒有設定 `role` 或 `role = member` 的帳號都是一般使用者。
- 目前 `shane17258@gmail.com` 已設為管理員；其他新帳號預設為一般使用者。
- 既有資料庫若原本限制扇形只能由管理員修改，請執行 `supabase/migrations/20261205_sectors_for_members.sql` 放寬為所有登入者。

## 手機安裝（PWA）

- **iPhone / iPad**：用 Safari 開啟網站 → 分享鈕 → **加入主畫面**。
- **Android**：用 Chrome 開啟網站 → 右上選單 → **安裝應用程式**（或「加到主畫面」）。
- 也可在網頁的「備份／匯入」分頁看到「安裝到桌面」卡片，按 **安裝** 即可。
- 安裝後會以獨立視窗開啟，並支援離線讀取最近快取的站台資料；地圖圖磚與資料庫即時同步仍需要網路。

## 部署

推送到 `main` 分支後，GitHub Actions 會把整份靜態網站部署到 GitHub Pages。`supabase-config.js` 的 publishable key（或舊版 anon key）是設計給前端使用的公開金鑰，實際寫入權限由 Row Level Security 控制；請勿把 secret key／service_role 放進前端。

## 已知限制

- 需要 Supabase 免費帳號；免費專案閒置數日會自動暫停，收到通知後在 Dashboard 按 Restore 即可。
- 請在 Supabase 關閉公開註冊，只保留管理員建立的帳號；一般使用者無法刪除站台或匯入 Excel。
- 照片存放在 Supabase Storage，刪除站台時會一併刪除照片，無法復原。
- 網頁壓縮使用瀏覽器解碼；少數 iPhone HEIC 照片若瀏覽器無法解碼，會以原檔上傳。
