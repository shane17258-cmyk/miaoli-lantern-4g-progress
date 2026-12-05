#!/usr/bin/env python3
"""Generate supabase/seed.sql from site.xlsx.

Usage:
    python tools/xlsx_to_sql.py

The SQL is meant to be pasted into the Supabase SQL Editor once, after
schema.sql. It replaces every row in sites / sectors / inventory.
"""

from __future__ import annotations

import datetime as dt
from pathlib import Path

from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[1]
XLSX_PATH = ROOT / "site.xlsx"
OUT_PATH = ROOT / "supabase" / "seed.sql"


def text(value) -> str:
    return "" if value is None else str(value).strip()


def number(value, fallback=0.0) -> float:
    try:
        return float(str(value).replace(",", "").strip())
    except (TypeError, ValueError):
        return fallback


def integer(value, fallback=0) -> int:
    return int(round(number(value, fallback)))


def pad(value, digits: int) -> int:
    return max(0, min(100, integer(value, 0)))


def sql(value) -> str:
    if value is None:
        return "NULL"
    return "'" + str(value).replace("'", "''") + "'"


def rows(worksheet):
    data = list(worksheet.iter_rows(values_only=True))
    if not data:
        return [], []
    headers = [text(cell) for cell in data[0]]
    records = []
    for row in data[1:]:
        if not any(text(cell) for cell in row):
            continue
        records.append({headers[i]: row[i] for i in range(min(len(headers), len(row)))})
    return headers, records


def main() -> None:
    wb = load_workbook(XLSX_PATH, data_only=True)

    _, sites = rows(wb["臨時台進度"])
    _, sectors = rows(wb["扇形規劃"])
    inv_sheet = next((name for name in wb.sheetnames if "設備" in name), None)
    _, inventory = rows(wb[inv_sheet]) if inv_sheet else ([], [])

    lines = [
        "-- 由 tools/xlsx_to_sql.py 自動產生，請勿手改。",
        f"-- 來源：site.xlsx（{dt.datetime.now():%Y-%m-%d %H:%M}）",
        "-- 警告：此檔會清空既有站台、扇形、設備與圖片記錄，僅供首次建置使用。",
        "begin;",
        "delete from public.site_photos where id is not null;",
        "delete from public.inventory where id is not null;",
        "delete from public.sectors where id is not null;",
        "delete from public.sites where id is not null;",
        "",
        "insert into public.sites (",
        "  name, ran, style, owner, lat, lng, photo_url,",
        "  config_4g, config_5g, ru_4g, ru_5g, power, power_4g, power_5g, sys_4g, sys_5g,",
        "  power_progress, power_note, fiber_progress, fiber_note,",
        "  eng_progress, eng_note, on_air_progress, on_air_note, sort_order",
        ") values",
    ]

    site_values = []
    for index, row in enumerate(sites):
        site_values.append("(" + ", ".join([
            sql(text(row.get("name"))),
            sql(text(row.get("RAN"))),
            sql(text(row.get("style"))),
            sql(text(row.get("owner"))),
            f"{number(row.get('lat')):.8f}",
            f"{number(row.get('lng')):.8f}",
            sql(text(row.get("現場圖片"))),
            sql(text(row.get("config_4G"))),
            sql(text(row.get("config_5G"))),
            sql(text(row.get("RU_4G"))),
            sql(text(row.get("RU_5G"))),
            sql(text(row.get("power"))),
            sql(text(row.get("power_4G"))),
            sql(text(row.get("power_5G"))),
            sql(text(row.get("sys_4G"))),
            sql(text(row.get("sys_5G"))),
            str(pad(row.get("powerProgress"), 0)),
            sql(text(row.get("powerNote"))),
            str(pad(row.get("fiberProgress"), 0)),
            sql(text(row.get("fiberNote"))),
            str(pad(row.get("engProgress"), 0)),
            sql(text(row.get("engNote"))),
            str(pad(row.get("onAirProgress"), 0)),
            sql(text(row.get("onAirNote"))),
            str(index),
        ]) + ")")
    lines.append(",\n".join(site_values) + ";")
    lines.append("")

    if sectors:
        lines.append(
            "insert into public.sectors (name, lat, lon, radius_m, center_azimuth, beamwidth, type, sort_order) values"
        )
        sector_values = []
        for index, row in enumerate(sectors):
            sector_values.append("(" + ", ".join([
                sql(text(row.get("name"))),
                f"{number(row.get('lat')):.8f}",
                f"{number(row.get('lon')):.8f}",
                f"{number(row.get('radius_m'), 50):.2f}",
                str(integer(row.get("center_azimuth"), 0)),
                str(integer(row.get("beamwidth"), 60)),
                sql(text(row.get("type"))),
                str(index),
            ]) + ")")
        lines.append(",\n".join(sector_values) + ";")
        lines.append("")

    if inventory:
        lines.append("insert into public.inventory (site_name, equip_type, item, serial, qty, sort_order) values")
        inventory_values = []
        for index, row in enumerate(inventory):
            inventory_values.append("(" + ", ".join([
                sql(text(row.get("站台名稱"))),
                sql(text(row.get("設備類型"))),
                sql(text(row.get("設備")) or text(row.get("項目"))),
                sql(text(row.get("序號"))),
                sql(text(row.get("數量")) or "1"),
                str(index),
            ]) + ")")
        lines.append(",\n".join(inventory_values) + ";")
        lines.append("")

    lines.append("commit;")
    lines.append("")

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text("\n".join(lines), encoding="utf-8")
    print(f"wrote {OUT_PATH.relative_to(ROOT)}: {len(sites)} sites, {len(sectors)} sectors, {len(inventory)} inventory")


if __name__ == "__main__":
    main()
