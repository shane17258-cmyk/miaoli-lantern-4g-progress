-- 2026-12-05：設備清單新增「設備類型」欄位
-- 在 Supabase SQL Editor 執行一次即可；可重複執行。
-- 也可以直接重新執行整份 supabase/schema.sql（效果相同）。

alter table public.inventory
  add column if not exists equip_type text not null default '';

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
  if coalesce(auth.role(), '') <> 'authenticated' then
    raise exception 'not authorized';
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
