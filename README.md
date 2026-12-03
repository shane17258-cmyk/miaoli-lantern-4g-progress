# 苗栗燈會｜基地台部署監控

以地圖為核心的靜態監控頁面，呈現苗栗燈會臨時台與扇形涵蓋規劃。資料來源為 `site.xlsx`，可在網頁上直接編輯站台進度與設備資料，再匯出／覆寫回 Excel。

- 線上瀏覽：<https://shane17258-cmyk.github.io/miaoli-lantern-4g-progress/>
- 資料檔：`site.xlsx`（三個工作表）
- 前端：Leaflet 地圖 + SheetJS Excel 讀寫，無需後端
- 資料載入：每次開啟頁面都會讀取 repo 根目錄的 `site.xlsx`；`data.js` 僅作為無法讀取 Excel 時的離線備援。

## 功能

- **地圖監控**：站台釘選、扇形涵蓋圖層、依負責人／RAN／樣式／電力／開台狀態著色。
- **站台清單**：搜尋、下拉篩選、進度條與平均進度，點選開啟詳情。
- **站台詳情**：電力／光纖／工程／開台四項進度與備註、4G/5G 組態、RU 設備清單、現場圖片。
- **總覽儀表板**：站台數、已開台、平均開台、待開台、各階段平均、負責人工作量、開台分布與待開台焦點。
- **網頁編修**：新增／編輯／刪除站台，修改進度、備註、組態與 RU 設備列；變更暫存在瀏覽器 `localStorage`。
- **Excel 同步**：匯入 `site.xlsx`、下載更新後的 Excel，或在桌機直接覆寫 OneDrive 裡的檔案。
- **手機版**：地圖＋底部清單的雙區版面，表單全螢幕顯示，適合現場用手機更新。

## Excel 同步流程

靜態網站無法直接取得 Microsoft 帳號權限，所以不會在背景偷偷寫入 OneDrive；請依下列方式完成同步。

### 桌機（Chrome / Edge）

1. 在網頁上編輯資料，右上角「Excel 同步」會出現未匯出提示。
2. 進入「同步」分頁，按 **直接覆寫 Excel（桌機）**。
3. 選擇 OneDrive 資料夾中的 `site.xlsx`（建議先關閉 Excel，避免檔案鎖定）。
4. 檔案寫回後，OneDrive 會自動上傳。
5. 若要更新公開網站，請在專案資料夾提交並推送 `site.xlsx`；網站重新整理後會直接讀取最新檔案。

### 手機

1. 編輯完成後，進入「同步」分頁，按 **下載更新後的 Excel**。
2. 用 OneDrive App 開啟下載的 `site.xlsx`，取代原本的檔案。
3. 若要更新公開網站，再到 GitHub 網頁把同一個 `site.xlsx` 上傳到 repo 根目錄並提交；等部署完成後重新整理網站。

> **重要**：OneDrive 與 GitHub Pages 是兩個獨立位置。只更新 OneDrive 不會改變公開網站；公開網站必須更新 repo 中的 `site.xlsx`。網站載入時會直接解析該檔案，所以不需要另外執行轉檔。

### 匯入既有 Excel

「同步」分頁 → **匯入 Excel 檔案**，選擇符合格式的 `site.xlsx`。匯入會取代目前瀏覽器中的資料，並保留三個工作表內容。

## Excel 格式

`site.xlsx` 需包含以下三個工作表（欄位名稱請保持一致）：

| 工作表 | 欄位 |
| --- | --- |
| `扇形規劃` | `name`, `lat`, `lon`, `radius_m`, `center_azimuth`, `beamwidth`, `type` |
| `臨時台進度` | `RAN`, `name`, `style`, `現場圖片`, `lat`, `lng`, `owner`, `powerProgress`, `powerNote`, `fiberProgress`, `fiberNote`, `engProgress`, `engNote`, `onAirProgress`, `onAirNote`, `config_4G`, `config_5G`, `RU_4G`, `RU_5G`, `power`, `power_4G`, `power_5G`, `sys_4G`, `sys_5G` |
| `設備序號與數量` | `站台名稱`, `項目`, `序號`, `數量` |

- 進度欄位為 0–100 的整數。
- `設備序號與數量` 以「站台名稱」對應 `臨時台進度` 的 `name`。
- `現場圖片` 若填本機路徑（例如 `C:\Users\...`），網站無法讀取，只會顯示路徑提示；請改用 `https://` 網址或 `images/` 相對路徑。

## 檔案結構

```
index.html                 頁面結構
site.css                   版面與手機版樣式
site.js                    地圖、編輯、Excel 匯入匯出邏輯
data.js                    site.xlsx 無法載入時的離線備援（可選）
site.xlsx                  Excel 資料來源（同步 OneDrive、repo）
tools/xlsx_to_js.py        選用：由 site.xlsx 重新產生 data.js 備援
vendor/leaflet/            Leaflet 1.9.4（離線自帶）
vendor/xlsx/               SheetJS 0.18.5（離線自帶）
.github/workflows/pages.yml GitHub Pages 部署流程
```

`app.js`、`styles.css` 是舊版營運中心儀表板檔案，目前未被新頁面引用，保留僅供對照。

## 本機預覽

```powershell
python -m http.server 8000
```

開啟 <http://localhost:8000/>。網站會透過 HTTP 讀取同資料夾的 `site.xlsx`。

若直接雙擊 `index.html`（`file://`），瀏覽器會阻擋 Excel 讀取，此時改用 `data.js` 備援資料。修改 `site.xlsx` 後可選擇性更新備援：

```powershell
pip install openpyxl
python tools/xlsx_to_js.py
```

## 部署

推送到 `main` 分支後，GitHub Actions 會上傳整份靜態網站並部署到 GitHub Pages；`site.xlsx` 會一起部署，前端於瀏覽器載入時解析。

```powershell
git add .
git commit -m "更新苗栗燈會基地台監控"
git push
```

## 已知限制

- 靜態網站沒有後端，無法自動寫入 OneDrive；需透過上述「直接覆寫」或「下載後上傳」完成。
- 網頁編輯暫存在各瀏覽器的 `localStorage`，換裝置不會自動同步。
- 直接覆寫檔案需要支援 File System Access API 的桌機 Chrome／Edge；其他瀏覽器會改用下載。
- 現場圖片若為本機路徑，部署後無法顯示。
