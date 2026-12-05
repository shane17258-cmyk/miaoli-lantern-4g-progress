-- 2026-12-05：多帳號與管理員權限
-- 在 Supabase SQL Editor 執行一次即可；可重複執行。
--
-- 權限規則：
--   * 一般使用者（role 未設定或 = member）：可新增／編輯站台、設備、照片
--   * 管理員（role = admin）：可刪除站台、修改扇形、從 Excel 匯入資料庫
--
-- 管理員角色存放在 auth.users.raw_app_meta_data.role，登入後會出現在 JWT
-- 的 app_metadata.role。修改角色後，該帳號需要重新登入才會生效。

-- ---------------------------------------------------------
-- 1. 管理員判斷函式
-- ---------------------------------------------------------
create or replace function public.is_admin()
returns boolean
language sql
stable
set search_path = public
as $$
  select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin';
$$;

revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to authenticated;

-- ---------------------------------------------------------
-- 2. 站台：登入者可新增／編輯，只有管理員可刪除
-- ---------------------------------------------------------
drop policy if exists "authenticated write sites" on public.sites;
drop policy if exists "authenticated insert sites" on public.sites;
drop policy if exists "authenticated update sites" on public.sites;
drop policy if exists "admin delete sites" on public.sites;

create policy "authenticated insert sites" on public.sites
  for insert to authenticated with check (true);

create policy "authenticated update sites" on public.sites
  for update to authenticated using (true) with check (true);

create policy "admin delete sites" on public.sites
  for delete to authenticated using (public.is_admin());

-- ---------------------------------------------------------
-- 3. 扇形：只有管理員可修改（Excel 匯入由 security definer 函式處理）
-- ---------------------------------------------------------
drop policy if exists "authenticated write sectors" on public.sectors;
drop policy if exists "admin write sectors" on public.sectors;

create policy "admin write sectors" on public.sectors
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- ---------------------------------------------------------
-- 4. Excel 匯入：只有管理員可以執行
-- ---------------------------------------------------------
create or replace function public.replace_dataset(
  p_sites jsonb,
  p_sectors jsonb,
  p_inventory jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception '只有管理員可以匯入資料庫';
  end if;

  delete from public.sectors where id is not null;
  insert into public.sectors (name, lat, lon, radius_m, center_azimuth, beamwidth, type, sort_order)
  select x.name, x.lat, x.lon, x.radius_m, x.center_azimuth, x.beamwidth, x.type, x.sort_order
  from jsonb_to_recordset(coalesce(p_sectors, '[]'::jsonb)) as x(
    name text, lat double precision, lon double precision, radius_m double precision,
    center_azimuth int, beamwidth int, type text, sort_order int
  );

  delete from public.sites
  where name not in (
    select x.name
    from jsonb_to_recordset(coalesce(p_sites, '[]'::jsonb)) as x(name text)
    where x.name is not null and x.name <> ''
  );

  insert into public.sites (
    name, ran, style, owner, lat, lng, photo_url,
    config_4g, config_5g, ru_4g, ru_5g, power, power_4g, power_5g, sys_4g, sys_5g,
    power_progress, power_note, fiber_progress, fiber_note,
    eng_progress, eng_note, on_air_progress, on_air_note, sort_order
  )
  select
    x.name, x.ran, x.style, x.owner, x.lat, x.lng, x.photo_url,
    x.config_4g, x.config_5g, x.ru_4g, x.ru_5g, x.power, x.power_4g, x.power_5g, x.sys_4g, x.sys_5g,
    x.power_progress, x.power_note, x.fiber_progress, x.fiber_note,
    x.eng_progress, x.eng_note, x.on_air_progress, x.on_air_note, x.sort_order
  from jsonb_to_recordset(coalesce(p_sites, '[]'::jsonb)) as x(
    name text, ran text, style text, owner text, lat double precision, lng double precision,
    photo_url text, config_4g text, config_5g text, ru_4g text, ru_5g text,
    power text, power_4g text, power_5g text, sys_4g text, sys_5g text,
    power_progress int, power_note text, fiber_progress int, fiber_note text,
    eng_progress int, eng_note text, on_air_progress int, on_air_note text, sort_order int
  )
  on conflict (name) do update set
    ran = excluded.ran,
    style = excluded.style,
    owner = excluded.owner,
    lat = excluded.lat,
    lng = excluded.lng,
    photo_url = excluded.photo_url,
    config_4g = excluded.config_4g,
    config_5g = excluded.config_5g,
    ru_4g = excluded.ru_4g,
    ru_5g = excluded.ru_5g,
    power = excluded.power,
    power_4g = excluded.power_4g,
    power_5g = excluded.power_5g,
    sys_4g = excluded.sys_4g,
    sys_5g = excluded.sys_5g,
    power_progress = excluded.power_progress,
    power_note = excluded.power_note,
    fiber_progress = excluded.fiber_progress,
    fiber_note = excluded.fiber_note,
    eng_progress = excluded.eng_progress,
    eng_note = excluded.eng_note,
    on_air_progress = excluded.on_air_progress,
    on_air_note = excluded.on_air_note,
    sort_order = excluded.sort_order,
    updated_at = now();

  delete from public.inventory where id is not null;
  insert into public.inventory (site_name, equip_type, item, serial, qty, sort_order)
  select x.site_name, coalesce(x.equip_type, ''), x.item, x.serial, x.qty, x.sort_order
  from jsonb_to_recordset(coalesce(p_inventory, '[]'::jsonb)) as x(
    site_name text, equip_type text, item text, serial text, qty text, sort_order int
  )
  where x.site_name is not null;
end;
$$;

revoke all on function public.replace_dataset(jsonb, jsonb, jsonb) from public;
grant execute on function public.replace_dataset(jsonb, jsonb, jsonb) to authenticated;

-- ---------------------------------------------------------
-- 5. 將目前的共用帳號設為管理員
--    如果帳號 Email 不同，請改成實際的管理員 Email。
-- ---------------------------------------------------------
update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
  || jsonb_build_object('role', 'admin'),
  updated_at = now()
where lower(email) = lower('shane17258@gmail.com');

-- 其他帳號不需要寫入 role；沒有 role 或 role = member 就是一般使用者。
-- 之後要新增管理員，執行：
--   update auth.users
--   set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
--     || jsonb_build_object('role', 'admin'),
--     updated_at = now()
--   where lower(email) = lower('另一個管理員@example.com');
