-- 2026-12-05：扇形修改下放給所有登入者
-- 在 Supabase SQL Editor 執行一次即可；可重複執行。
--
-- 執行後：
--   * 一般使用者與管理員都可以新增／修改／刪除扇形
--   * 刪除站台、從 Excel 匯入資料庫仍限管理員

drop policy if exists "admin write sectors" on public.sectors;
drop policy if exists "authenticated write sectors" on public.sectors;

create policy "authenticated write sectors" on public.sectors
  for all to authenticated using (true) with check (true);

notify pgrst, 'reload schema';
