-- =========================================================
-- 苗栗燈會 · 基地台部署監控 — Supabase schema
-- ---------------------------------------------------------
-- 使用方式：
--   1. 建立 Supabase 專案
--   2. 左側 SQL Editor → New query → 貼上整份內容 → Run
--   3. 到 Storage 確認已建立 site-photos 公開 bucket
--   4. 到 Authentication → Users → Add user 建立共用帳號
--      （建議關閉 Confirm email，或使用真實信箱完成驗證）
-- =========================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------
-- 站台
-- ---------------------------------------------------------
create table if not exists public.sites (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  ran text not null default '',
  style text not null default '',
  owner text not null default '',
  lat double precision not null,
  lng double precision not null,
  photo_url text not null default '',
  config_4g text not null default '',
  config_5g text not null default '',
  ru_4g text not null default '',
  ru_5g text not null default '',
  power text not null default '',
  power_4g text not null default '',
  power_5g text not null default '',
  sys_4g text not null default '',
  sys_5g text not null default '',
  power_progress int not null default 0 check (power_progress between 0 and 100),
  power_note text not null default '',
  fiber_progress int not null default 0 check (fiber_progress between 0 and 100),
  fiber_note text not null default '',
  eng_progress int not null default 0 check (eng_progress between 0 and 100),
  eng_note text not null default '',
  on_air_progress int not null default 0 check (on_air_progress between 0 and 100),
  on_air_note text not null default '',
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------
-- 扇形規劃
-- ---------------------------------------------------------
create table if not exists public.sectors (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  lat double precision not null,
  lon double precision not null,
  radius_m double precision not null default 50,
  center_azimuth int not null default 0,
  beamwidth int not null default 60,
  type text not null default '',
  sort_order int not null default 0
);

-- ---------------------------------------------------------
-- RU 設備清單
-- ---------------------------------------------------------
create table if not exists public.inventory (
  id uuid primary key default gen_random_uuid(),
  site_name text not null references public.sites(name) on update cascade on delete cascade,
  equip_type text not null default '',
  item text not null default '',
  serial text not null default '',
  qty text not null default '1',
  sort_order int not null default 0
);

-- 既有資料庫補上「設備類型」欄位（可重複執行）
alter table public.inventory add column if not exists equip_type text not null default '';

create index if not exists inventory_site_name_idx on public.inventory (site_name);

-- ---------------------------------------------------------
-- 現場圖片（實際檔案在 Storage bucket）
-- ---------------------------------------------------------
create table if not exists public.site_photos (
  id uuid primary key default gen_random_uuid(),
  site_name text not null references public.sites(name) on update cascade on delete cascade,
  storage_path text not null unique,
  url text not null,
  caption text not null default '',
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists site_photos_site_name_idx on public.site_photos (site_name);

-- ---------------------------------------------------------
-- updated_at 自動更新
-- ---------------------------------------------------------
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists sites_touch_updated_at on public.sites;
create trigger sites_touch_updated_at
  before update on public.sites
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------
-- 權限：任何人可讀，登入者才能寫
-- ---------------------------------------------------------
alter table public.sites enable row level security;
alter table public.sectors enable row level security;
alter table public.inventory enable row level security;
alter table public.site_photos enable row level security;

-- 管理員判斷：auth.users.raw_app_meta_data.role = 'admin'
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

drop policy if exists "public read sites" on public.sites;
create policy "public read sites" on public.sites for select using (true);

drop policy if exists "public read sectors" on public.sectors;
create policy "public read sectors" on public.sectors for select using (true);

drop policy if exists "public read inventory" on public.inventory;
create policy "public read inventory" on public.inventory for select using (true);

drop policy if exists "public read photos" on public.site_photos;
create policy "public read photos" on public.site_photos for select using (true);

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

drop policy if exists "authenticated write sectors" on public.sectors;
drop policy if exists "admin write sectors" on public.sectors;
create policy "admin write sectors" on public.sectors
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "authenticated write inventory" on public.inventory;
create policy "authenticated write inventory" on public.inventory
  for all to authenticated using (true) with check (true);

drop policy if exists "authenticated write photos" on public.site_photos;
create policy "authenticated write photos" on public.site_photos
  for all to authenticated using (true) with check (true);

grant usage on schema public to anon, authenticated;
grant select on public.sites, public.sectors, public.inventory, public.site_photos to anon;
grant select, insert, update, delete on public.sites, public.sectors, public.inventory, public.site_photos to authenticated;

-- ---------------------------------------------------------
-- Excel 匯入：以一份資料取代全部站台／扇形／設備
-- （保留同名站台的圖片）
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
-- 圖片儲存空間：site-photos（公開讀取）
-- ---------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('site-photos', 'site-photos', true, 20971520, array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/heic', 'image/heif'])
on conflict (id) do update
set public = true,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "site photos public read" on storage.objects;
create policy "site photos public read" on storage.objects
  for select using (bucket_id = 'site-photos');

drop policy if exists "site photos auth insert" on storage.objects;
create policy "site photos auth insert" on storage.objects
  for insert to authenticated with check (bucket_id = 'site-photos');

drop policy if exists "site photos auth update" on storage.objects;
create policy "site photos auth update" on storage.objects
  for update to authenticated using (bucket_id = 'site-photos') with check (bucket_id = 'site-photos');

drop policy if exists "site photos auth delete" on storage.objects;
create policy "site photos auth delete" on storage.objects
  for delete to authenticated using (bucket_id = 'site-photos');

-- ---------------------------------------------------------
-- 即時更新：其他裝置修改後自動刷新
-- ---------------------------------------------------------
do $$
begin
  alter publication supabase_realtime add table public.sites;
exception when duplicate_object or undefined_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.sectors;
exception when duplicate_object or undefined_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.inventory;
exception when duplicate_object or undefined_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.site_photos;
exception when duplicate_object or undefined_object then null;
end $$;
