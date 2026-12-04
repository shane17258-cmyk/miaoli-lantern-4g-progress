/* =========================================================
   Supabase 連線設定
   ---------------------------------------------------------
   1. 到 https://supabase.com 建立專案
   2. 在 Settings → API Keys（或 Connect）取得 Project URL 與 Publishable key
      （舊版專案可用 anon key；兩者都是公開金鑰，可放在前端）
   3. 把下面兩個值填進來
   4. 依 supabase/schema.sql 建立資料表與圖片空間
   ========================================================= */

window.SUPABASE_CONFIG = {
  url: 'https://dkwzbxkzjozwayzqwduk.supabase.co',
  anonKey: 'sb_publishable_l3Ai-MvU6zfwN5WnwXY4Rg_z5HPO-lT',
  bucket: 'site-photos',
};
