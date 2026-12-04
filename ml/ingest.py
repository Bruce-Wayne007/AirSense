"""Reusable ingestion pipeline - fully driven by config/cities.yaml.

    python ml/ingest.py                      # all cities
    python ml/ingest.py --cities delhi,pune  # subset (used for the pilot)

Steps
  1. upsert cities / areas / stations from config
  2. load calendar events and OSM land-use features
  3. download 12 months of hourly air quality + weather per area
  4. compute CPCB AQI, flag quality, write to Postgres
  5. compute the per-city data coverage report and quality score

Every step is idempotent: re-running only fills gaps.
"""
from __future__ import annotations

import argparse
import math
import sys
from datetime import datetime, timezone

import numpy as np
import pandas as pd

from common import (
    connect, compute_aqi, copy_rows, daterange_days, fetch_air_quality,
    fetch_weather_archive, load_calendar, load_config, log_job,
)

COLUMNS = ["station_id", "area_id", "timestamp", "pm25", "pm10", "no2", "so2",
           "co", "o3", "aqi", "dominant_pollutant", "quality_flag", "is_estimated", "source"]


def upsert_geography(conn, cfg):
    with conn.cursor() as cur:
        for c in cfg["cities"]:
            cur.execute(
                """INSERT INTO cities (city_id, name, state, latitude, longitude, timezone,
                                       bounding_box, population, status)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,'active')
                   ON CONFLICT (city_id) DO UPDATE
                     SET name=EXCLUDED.name, state=EXCLUDED.state,
                         latitude=EXCLUDED.latitude, longitude=EXCLUDED.longitude,
                         bounding_box=EXCLUDED.bounding_box, population=EXCLUDED.population""",
                (c["id"], c["name"], c.get("state"), c["lat"], c["lon"],
                 c.get("timezone") or cfg["timezone"], c["bbox"], c.get("population")),
            )
            for a in c["areas"]:
                cur.execute(
                    """INSERT INTO areas (city_id, name, latitude, longitude)
                       VALUES (%s,%s,%s,%s)
                       ON CONFLICT (city_id, name) DO UPDATE
                         SET latitude=EXCLUDED.latitude, longitude=EXCLUDED.longitude""",
                    (c["id"], a["name"], a["lat"], a["lon"]),
                )
                cur.execute(
                    """INSERT INTO stations (station_id, city_id, area_id, name, latitude, longitude, source, kind)
                       SELECT %s, %s, area_id, %s, %s, %s, 'open-meteo-cams', 'grid_model'
                       FROM areas WHERE city_id=%s AND name=%s
                       ON CONFLICT (station_id) DO NOTHING""",
                    (f"{c['id']}-{slug(a['name'])}", c["id"], f"{a['name']} (CAMS grid)",
                     a["lat"], a["lon"], c["id"], a["name"]),
                )
    conn.commit()


def validate_config(cfg: dict) -> list[str]:
    """Return a list of human-readable problems with the city config.

    Called before every ingestion run so a typo in cities.yaml fails fast
    instead of silently producing a half-empty city.
    """
    errors: list[str] = []
    seen_cities: set[str] = set()
    seen_areas: set[str] = set()
    for c in cfg.get("cities", []):
        cid = c.get("id", "")
        for key in ("id", "name", "state", "lat", "lon", "bbox", "areas"):
            if key not in c:
                errors.append(f"city {cid or '?'}: missing key '{key}'")
        if cid in seen_cities:
            errors.append(f"duplicate city id '{cid}'")
        seen_cities.add(cid)
        bbox = c.get("bbox")
        if not bbox or len(bbox) != 4:
            errors.append(f"city {cid}: bbox must be [south, west, north, east]")
            continue
        s, w, n, e = bbox
        if not (s < n and w < e):
            errors.append(f"city {cid}: bbox is not ordered south<west<north<east")
        if len(c.get("areas", [])) < 3:
            errors.append(f"city {cid}: needs at least 3 neighbourhood areas")
        for a in c.get("areas", []):
            aid = a.get("id", "")
            if aid in seen_areas:
                errors.append(f"duplicate area id '{aid}'")
            seen_areas.add(aid)
            if not all(k in a for k in ("id", "name", "lat", "lon")):
                errors.append(f"area {aid or '?'}: needs id, name, lat, lon")
                continue
            if not (s <= a["lat"] <= n and w <= a["lon"] <= e):
                errors.append(f"area {aid} lies outside the bbox of city {cid}")
    return errors


def slug(s: str) -> str:
    return "".join(ch if ch.isalnum() else "-" for ch in s.lower()).strip("-")


def load_calendar_events(conn, cfg):
    cal = load_calendar()
    rows = []
    for e in cal["events"]:
        cities = e.get("cities") or [None]
        for cid in cities:
            rows.append((e["date"], cid, e["name"], e["type"],
                         describe_impact(e), float(e["impact_weight"])))
    for s in cal.get("seasons", []):
        for d in daterange_days(str(s["start"]), str(s["end"])):
            for cid in (s.get("cities") or [None]):
                rows.append((str(d), cid, s["name"], s["type"],
                             describe_impact(s), float(s["impact_weight"])))
    with conn.cursor() as cur:
        cur.execute("DELETE FROM calendar_events")
        for r in rows:
            cur.execute(
                """INSERT INTO calendar_events (date, city_id, name, type, expected_impact, impact_weight)
                   VALUES (%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING""", r)
    conn.commit()
    return len(rows)


def describe_impact(e):
    w = float(e.get("impact_weight", 0))
    if w >= 0.8:
        return "High - expect sharp AQI spikes"
    if w >= 0.4:
        return "Moderate - elevated AQI likely"
    if w > 0:
        return "Low - minor change expected"
    return "Beneficial - cleaner air likely"


def load_area_features(conn):
    import yaml
    from common import CONFIG_DIR
    path = CONFIG_DIR / "area_features.yaml"
    if not path.exists():
        print("  ! area_features.yaml missing - run ml/enrich_landuse.py")
        return 0
    data = yaml.safe_load(open(path))
    n = 0
    with conn.cursor() as cur:
        for city_id, areas in data.items():
            for name, f in areas.items():
                cur.execute(
                    """INSERT INTO area_features (area_id, road_density, traffic_index,
                           industrial_distance_km, industrial_share_pct, green_cover_pct,
                           population_density, source)
                       SELECT area_id, %s,%s,%s,%s,%s,%s,%s FROM areas
                       WHERE city_id=%s AND name=%s
                       ON CONFLICT (area_id) DO UPDATE SET
                         road_density=EXCLUDED.road_density, traffic_index=EXCLUDED.traffic_index,
                         industrial_distance_km=EXCLUDED.industrial_distance_km,
                         industrial_share_pct=EXCLUDED.industrial_share_pct,
                         green_cover_pct=EXCLUDED.green_cover_pct,
                         population_density=EXCLUDED.population_density,
                         source=EXCLUDED.source, updated_at=now()""",
                    (f["road_density"], f["traffic_index"], f["industrial_distance_km"],
                     f["industrial_share_pct"], f["green_cover_pct"], f["population_density"],
                     f["source"], city_id, name))
                n += 1
    conn.commit()
    return n


def get_areas(conn, city_ids):
    with conn.cursor() as cur:
        cur.execute(
            """SELECT a.area_id, a.city_id, a.name, a.latitude, a.longitude,
                      s.station_id, c.timezone
               FROM areas a
               JOIN cities c USING (city_id)
               LEFT JOIN stations s ON s.area_id = a.area_id
               WHERE a.city_id = ANY(%s) ORDER BY a.city_id, a.name""", (city_ids,))
        return cur.fetchall()


def ingest_area(conn, area, start, end):
    area_id, city_id, name, lat, lon, station_id, tz = area
    aq = fetch_air_quality(lat, lon, start, end)
    wx = fetch_weather_archive(lat, lon, start, end)

    aq["time"] = pd.to_datetime(aq["time"], utc=True)
    wx["time"] = pd.to_datetime(wx["time"], utc=True)
    aq = compute_aqi(aq)

    aq["quality_flag"] = "ok"
    aq.loc[aq["aqi"].isna(), "quality_flag"] = "missing"
    aq.loc[(aq["pm25"] > 900) | (aq["pm10"] > 1200), "quality_flag"] = "suspect"

    readings = []
    for r in aq.itertuples(index=False):
        readings.append((
            station_id, area_id, r.time.to_pydatetime(), clean(r.pm25), clean(r.pm10),
            clean(r.no2), clean(r.so2), clean(r.co), clean(r.o3), clean(r.aqi),
            r.dominant_pollutant, r.quality_flag, True, "open-meteo-cams",
        ))

    weather = []
    for r in wx.itertuples(index=False):
        weather.append((
            area_id, r.time.to_pydatetime(), clean(r.temperature), clean(r.humidity),
            clean(r.wind_speed), clean(r.wind_dir), clean(r.rainfall),
            clean(r.pressure), clean(r.cloud_cover), False,
        ))

    with conn.cursor() as cur:
        cur.execute("CREATE TEMP TABLE IF NOT EXISTS _ar (LIKE air_readings INCLUDING DEFAULTS) ON COMMIT DROP")
        cur.execute("TRUNCATE _ar")
        with cur.copy(f"COPY _ar ({', '.join(COLUMNS)}) FROM STDIN") as cp:
            for row in readings:
                cp.write_row(row)
        cur.execute("""INSERT INTO air_readings (""" + ", ".join(COLUMNS) + """)
                       SELECT """ + ", ".join(COLUMNS) + """
                       FROM _ar ON CONFLICT (area_id, timestamp) DO NOTHING""")
        n_aq = cur.rowcount

        cur.execute("CREATE TEMP TABLE IF NOT EXISTS _wx (LIKE weather INCLUDING DEFAULTS) ON COMMIT DROP")
        cur.execute("TRUNCATE _wx")
        with cur.copy("""COPY _wx (area_id, timestamp, temperature, humidity, wind_speed,
                        wind_dir, rainfall, pressure, cloud_cover, is_forecast) FROM STDIN""") as cp:
            for row in weather:
                cp.write_row(row)
        cur.execute("""INSERT INTO weather (area_id, timestamp, temperature, humidity, wind_speed,
                          wind_dir, rainfall, pressure, cloud_cover, is_forecast)
                       SELECT area_id, timestamp, temperature, humidity, wind_speed,
                          wind_dir, rainfall, pressure, cloud_cover, is_forecast
                       FROM _wx ON CONFLICT DO NOTHING""")
        n_wx = cur.rowcount
    conn.commit()
    return n_aq, n_wx, aq


def clean(v):
    if v is None:
        return None
    try:
        if isinstance(v, float) and math.isnan(v):
            return None
        if isinstance(v, (np.floating,)):
            return None if np.isnan(v) else float(v)
        if isinstance(v, np.integer):
            return int(v)
    except (TypeError, ValueError):
        return None
    return v


def coverage_report(conn, cfg, start, end):
    expected = (datetime.strptime(end, "%Y-%m-%d") - datetime.strptime(start, "%Y-%m-%d")).days * 24 + 24
    with conn.cursor() as cur:
        for c in cfg["cities"]:
            cur.execute(
                """SELECT count(*) AS n,
                          count(r.aqi) AS n_aqi,
                          min(r.timestamp), max(r.timestamp),
                          count(DISTINCT r.area_id)
                   FROM air_readings r JOIN areas a USING (area_id)
                   WHERE a.city_id = %s""", (c["id"],))
            n, n_aqi, tmin, tmax, n_areas = cur.fetchone()
            if not n:
                cur.execute("UPDATE cities SET data_quality_score=0, status='limited' WHERE city_id=%s",
                            (c["id"],))
                continue
            completeness = n_aqi / (expected * max(n_areas, 1))
            score = round(100 * completeness, 1)
            status = "active" if score >= 80 else ("limited" if score >= 50 else "paused")
            cur.execute("UPDATE cities SET data_quality_score=%s, status=%s WHERE city_id=%s",
                        (score, status, c["id"]))
            print(f"  {c['id']:<10} rows={n:>7}  completeness={score:>5}%  "
                  f"{str(tmin)[:10]} -> {str(tmax)[:10]}  areas={n_areas}  {status}")
    conn.commit()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cities", default="")
    args = ap.parse_args()

    cfg = load_config()
    problems = validate_config(cfg)
    if problems:
        print("invalid configuration:")
        for p in problems:
            print("  -", p)
        return 1
    wanted = [s for s in args.cities.split(",") if s] or [c["id"] for c in cfg["cities"]]
    all_cities = cfg["cities"]
    cfg["cities"] = [c for c in cfg["cities"] if c["id"] in wanted]
    start, end = cfg["history"]["start"], cfg["history"]["end"]

    conn = connect()
    print("== geography")
    # All configured cities are registered so that calendar/foreign keys stay
    # valid; only the requested subset gets data ingested.
    upsert_geography(conn, {**cfg, "cities": all_cities})
    print("== calendar:", load_calendar_events(conn, cfg), "rows")
    print("== area features:", load_area_features(conn), "rows")

    areas = get_areas(conn, wanted)
    print(f"== downloading {len(areas)} areas, {start} -> {end}")
    total_aq = total_wx = 0
    for i, area in enumerate(areas, 1):
        try:
            n_aq, n_wx, aq = ingest_area(conn, area, start, end)
            total_aq += n_aq
            total_wx += n_wx
            print(f"  [{i}/{len(areas)}] {area[1]}/{area[2]:<24} aq={n_aq:<5} wx={n_wx:<5} "
                  f"aqi_missing={int(aq['aqi'].isna().sum())}", flush=True)
        except Exception as exc:  # keep going, report at the end
            conn.rollback()
            print(f"  [{i}/{len(areas)}] FAILED {area[1]}/{area[2]}: {exc}", flush=True)

    print("== coverage")
    coverage_report(conn, cfg, start, end)
    log_job(conn, "ingest", "success", total_aq + total_wx,
            f"{len(areas)} areas, {total_aq} readings, {total_wx} weather rows")
    print(f"done: {total_aq} readings, {total_wx} weather rows")


if __name__ == "__main__":
    sys.exit(main())
