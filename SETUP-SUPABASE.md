# Supabase 建置步驟

只需要做一次，約 10 分鐘。完成後把 `supabase-config.js` 填好即可。

## 1. 建立專案

1. 到 <https://supabase.com> 註冊／登入。
2. **New project**：
   - Name：`miaoli-lantern`（自由填寫）
   - Database Password：自行設定一組強密碼（只會用於資料庫，請保存）
   - Region：`Southeast Asia (Singapore)` 或 `Northeast Asia (Tokyo)`（離台灣較近）
3. 等待專案初始化完成（約 2 分鐘）。

## 2. 建立資料表與圖片空間

1. 左側選 **SQL Editor** → **New query**。
2. 開啟本專案的 `supabase/schema.sql`，全部複製貼上，按 **Run**。
3. 再開一個 query，貼上 `supabase/seed.sql`，按 **Run**（匯入現有 24 站、134 扇形、179 筆設備）。
   - 如果之後想改用網頁的「從 Excel 匯入資料庫」，可略過這步。
4. 左側 **Storage** 應會出現 `site-photos` bucket，且為 Public。
   - 若沒有，手動建立：Name `site-photos`、Public bucket 開啟。

## 3. 建立帳號與管理員

1. 左側 **Authentication** → **Users** → **Add user** → **Create new user**。
2. 輸入負責人的信箱與密碼，勾選 **Auto Confirm User**。可以重複這個步驟建立多個帳號。
3. 重要：到 **Authentication** → **Sign In / Providers** → **Email**，關閉 **Allow new users to sign up**，避免陌生人自行註冊。
4. 一般使用者建立後即可登入，可新增／編輯站台、設備、照片與扇形。
5. 將管理員帳號加入 `role = admin`：到 **SQL Editor** 執行 `supabase/migrations/20261205_add_admin_roles.sql`，或直接執行：

```sql
update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
  || jsonb_build_object('role', 'admin'),
  updated_at = now()
where lower(email) = lower('管理員@example.com');
```

6. 修改角色後請**登出再登入**，新的角色才會生效。
7. 既有資料庫若扇形原本只有管理員能修改，請再執行 `supabase/migrations/20261205_sectors_for_members.sql`，放寬為所有登入者。

> 管理員可刪除站台、從 Excel 匯入資料庫；一般使用者可編輯站台、設備、照片與扇形。

## 4. 取得連線資訊

1. 點頁面上方綠色 **Connect**，或左側 **Settings → API Keys**。
2. 複製：
   - **Project URL**（形如 `https://abcdefgh.supabase.co`，不要加上 `/rest/v1/`）
   - **Publishable key**（`sb_publishable_...`）
     - 舊版專案若只有 **anon** key（`eyJ...`）也可以使用。
3. 打開 `supabase-config.js`，填入：

```js
window.SUPABASE_CONFIG = {
  url: 'https://abcdefgh.supabase.co',
  anonKey: 'sb_publishable_...',
  bucket: 'site-photos',
};
```

4. 重新整理網站，右上角會出現「登入」；登入後即可編輯。

> ⚠️ **Secret key**（`sb_secret_...`）或 **service_role** 權限過大，絕對不要放進前端或 `supabase-config.js`。

## 5. 驗證

1. 登入管理員帳號。
2. 新增一個測試站台、上傳一張照片、儲存。
3. 用另一個瀏覽器或手機開啟同一網址，確認資料與照片出現。
4. 到 Supabase **Table Editor** 檢查 `sites`、`site_photos` 是否有資料。
5. 測試完成後刪除測試站台（照片會一併刪除）。

## 常見問題

**登入後仍顯示唯讀？**
檢查 `supabase-config.js` 是否已部署到 GitHub（GitHub Pages 只會提供已提交的檔案），並確認瀏覽器 Console 沒有 CORS／401 錯誤。

**照片上傳失敗？**
確認 `site-photos` bucket 存在且為 public，並已執行 `schema.sql` 中的 Storage policies。單張上限 20MB。

**匯入 Excel 失敗？**
確認已用管理員帳號登入、Excel 工作表名稱與欄位符合 README 說明，且 `replace_dataset` function 已建立。一般使用者沒有匯入權限。

**免費專案被暫停？**
Supabase 免費專案閒置約 7 天會暫停，登入 Dashboard 按 **Restore project** 即可，資料不會遺失。
