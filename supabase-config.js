/* =========================================================
   Supabase 連線設定
   ---------------------------------------------------------
   1. 到 https://supabase.com 建立專案
   2. 在 Project Settings → API 取得 Project URL 與 anon public key
   3. 把下面兩個值填進來（anon key 是公開金鑰，可以放在前端）
   4. 依 supabase/schema.sql 建立資料表與圖片空間
   ========================================================= */

window.SUPABASE_CONFIG = {
  url: '',
  anonKey: '',
  bucket: 'site-photos',
};
