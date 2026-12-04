"""Shared helpers for the AirSense offline pipeline.

Everything that touches configuration, the database or the public APIs lives
here so that ingestion, training, evaluation and publishing all behave the
same way.
"""
from __future__ import annotations

import json
import os
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pandas as pd
import psycopg
import requests
import yaml

ROOT = Path(__file__).resolve().parents[1]
CONFIG_DIR = ROOT / "config"
RAW_DIR = ROOT / "data" / "raw"
PROC_DIR = ROOT / "data" / "processed"
MODEL_DIR = ROOT / "data" / "models"
for _d in (RAW_DIR, PROC_DIR, MODEL_DIR):
    _d.mkdir(parents=True, exist_ok=True)

DATABASE_URL = os.environ.get(
    "DATABASE_URL", "postgresql://postgres:postgres@localhost:5432/airsense"
)
OPEN_METEO_AQ = "https://air-quality-api.open-meteo.com/v1/air-quality"
OPEN_METEO_ARCHIVE = "https://archive-api.open-meteo.com/v1/archive"
OPEN_METEO_FORECAST = "https://api.open-meteo.com/v1/forecast"

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------

DEFAULT_TIMEZONE = "Asia/Kolkata"


def load_config(path: str | Path | None = None) -> dict:
    """Load cities.yaml (or an alternative config file, used by tests)."""
    with open(path or CONFIG_DIR / "cities.yaml") as fh:
        return yaml.safe_load(fh)


def load_calendar() -> dict:
    with open(CONFIG_DIR / "calendar.yaml") as fh:
        return yaml.safe_load(fh)


def areas_of(city: dict) -> list[dict]:
    """Areas for a city, with the city attached for convenience."""
    out = []
    for a in city.get("areas") or []:
        item = dict(a)
        item["city_id"] = city["id"]
        item["timezone"] = city.get("timezone", DEFAULT_TIMEZONE)
        out.append(item)
    return out


# ---------------------------------------------------------------------------
# Database
# ---------------------------------------------------------------------------


def connect() -> psycopg.Connection:
    return psycopg.connect(DATABASE_URL, autocommit=False)


def copy_rows(conn: psycopg.Connection, table: str, columns: list[str], rows):
    """Bulk insert with COPY. Returns number of rows written."""
    if not rows:
        return 0
    with conn.cursor() as cur:
        with cur.copy(
            f"COPY {table} ({', '.join(columns)}) FROM STDIN"
        ) as copy:
            for r in rows:
                copy.write_row(r)
    return len(rows)


def log_job(conn, job_name: str, status: str, rows: int = 0, note: str = "") -> int:
    with conn.cursor() as cur:
        cur.execute(
            """INSERT INTO job_runs (job_name, started_at, finished_at, status, rows_updated, error_note)
               VALUES (%s, now(), now(), %s, %s, %s) RETURNING run_id""",
            (job_name, status, rows, note[:1000]),
        )
        run_id = cur.fetchone()[0]
    conn.commit()
    return run_id


# ---------------------------------------------------------------------------
# CPCB AQI (Central Pollution Control Board, India)
# ---------------------------------------------------------------------------

# (C_low, C_high, I_low, I_high) for each pollutant.
AQI_BREAKPOINTS = {
    "pm25": [(0, 30, 0, 50), (30, 60, 51, 100), (60, 90, 101, 200),
             (90, 120, 201, 300), (120, 250, 301, 400), (250, 500, 401, 500)],
    "pm10": [(0, 50, 0, 50), (50, 100, 51, 100), (100, 250, 101, 200),
             (250, 350, 201, 300), (350, 430, 301, 400), (430, 600, 401, 500)],
    "no2": [(0, 40, 0, 50), (40, 80, 51, 100), (80, 180, 101, 200),
            (180, 280, 201, 300), (280, 400, 301, 400), (400, 800, 401, 500)],
    "so2": [(0, 40, 0, 50), (40, 80, 51, 100), (80, 380, 101, 200),
            (380, 800, 201, 300), (800, 1600, 301, 400), (1600, 2000, 401, 500)],
    "co": [(0, 1, 0, 50), (1, 2, 51, 100), (2, 10, 101, 200),
           (10, 17, 201, 300), (17, 34, 301, 400), (34, 50, 401, 500)],
    "o3": [(0, 50, 0, 50), (50, 100, 51, 100), (100, 168, 101, 200),
           (168, 208, 201, 300), (208, 748, 301, 400), (748, 1000, 401, 500)],
}

AQI_CATEGORIES = [
    (0, 50, "Good"),
    (51, 100, "Satisfactory"),
    (101, 200, "Moderate"),
    (201, 300, "Poor"),
    (301, 400, "Very Poor"),
    (401, 500, "Severe"),
]


def sub_index(values: np.ndarray, pollutant: str) -> np.ndarray:
    """CPCB sub-index for one pollutant (vectorised)."""
    bp = AQI_BREAKPOINTS[pollutant]
    out = np.full(values.shape, np.nan, dtype="float32")
    for c_lo, c_hi, i_lo, i_hi in bp:
        mask = (values >= c_lo) & (values <= c_hi) & np.isnan(out)
        out[mask] = (i_hi - i_lo) / (c_hi - c_lo) * (values[mask] - c_lo) + i_lo
    out[(values > bp[-1][1])] = 500.0
    return np.clip(out, 0, 500)


def aqi_category(aqi: float | int | None) -> str:
    if aqi is None or (isinstance(aqi, float) and np.isnan(aqi)):
        return "No data"
    for lo, hi, name in AQI_CATEGORIES:
        if lo <= aqi <= hi:
            return name
    return "Severe"


def compute_aqi(df: pd.DataFrame, co_unit: str = "ug") -> pd.DataFrame:
    """Adds CPCB sub-indices and the overall AQI.

    CPCB uses 24-hour averages for PM2.5/PM10/NO2/SO2 and 8-hour averages for
    CO/O3. We compute those rolling averages first (min_periods=6 so that the
    first hours of the record are not lost) and then the sub-index. At least
    three pollutants must be present for an AQI to be considered valid.
    """
    d = df.copy()
    # CO arrives in µg/m³ from Open-Meteo -> mg/m³ for CPCB breakpoints.
    # (Pass co_unit="mg" if the input is already in mg/m³.)
    if "co" in d and co_unit == "ug":
        d["co"] = d["co"] / 1000.0

    d["pm25_24h"] = d["pm25"].rolling(24, min_periods=6).mean()
    d["pm10_24h"] = d["pm10"].rolling(24, min_periods=6).mean()
    d["no2_24h"] = d["no2"].rolling(24, min_periods=6).mean()
    d["so2_24h"] = d["so2"].rolling(24, min_periods=6).mean()
    d["co_8h"] = d["co"].rolling(8, min_periods=4).mean()
    d["o3_8h"] = d["o3"].rolling(8, min_periods=4).mean()

    sub_cols = []
    for pol in ["pm25", "pm10", "no2", "so2", "co", "o3"]:
        col = f"{pol}_subindex"
        d[col] = sub_index(d[f"{pol}_24h" if pol in ("pm25", "pm10", "no2", "so2") else f"{pol}_8h"].to_numpy(dtype="float32"), pol)
        sub_cols.append(col)

    sub = d[sub_cols]
    vals = sub.to_numpy(dtype="float64")
    valid = ~np.isnan(vals)
    counts = valid.sum(axis=1)
    # Rows without any sub-index (e.g. the first hours of the record) stay NaN.
    aqi = np.where(counts > 0, np.nanmax(np.where(valid, vals, -1), axis=1), np.nan)
    aqi[counts < 3] = np.nan            # CPCB needs at least 3 pollutants
    d["aqi"] = np.round(np.clip(aqi, 0, 500))
    d["aqi_category"] = d["aqi"].apply(aqi_category)

    dom = np.full(len(d), None, dtype=object)
    rows = counts > 0
    if rows.any():
        best = np.nanargmax(np.where(valid[rows], vals[rows], -np.inf), axis=1)
        names = np.array([c.replace("_subindex", "") for c in sub_cols])
        dom[rows] = names[best]
    d["dominant_pollutant"] = dom
    d.loc[d["aqi"].isna(), "dominant_pollutant"] = None
    return d


# ---------------------------------------------------------------------------
# Open-Meteo clients (retry with backoff; free tier friendly)
# ---------------------------------------------------------------------------

HOURLY_AQ_VARS = [
    "pm2_5", "pm10", "nitrogen_dioxide", "sulphur_dioxide",
    "carbon_monoxide", "ozone",
]
HOURLY_WEATHER_VARS = [
    "temperature_2m", "relative_humidity_2m", "wind_speed_10m",
    "wind_direction_10m", "precipitation", "surface_pressure", "cloud_cover",
]


def _get(url: str, params: dict, tries: int = 4) -> dict:
    last = None
    for attempt in range(tries):
        try:
            r = requests.get(url, params=params, timeout=90,
                             headers={"User-Agent": "AirSense/1.0 (research)"})
            if r.status_code == 200:
                return r.json()
            if r.status_code in (429, 500, 502, 503, 504):
                last = f"HTTP {r.status_code}"
            else:
                raise RuntimeError(f"{url} -> {r.status_code}: {r.text[:300]}")
        except requests.RequestException as exc:  # network hiccups
            last = str(exc)
        time.sleep(2 ** attempt)
    raise RuntimeError(f"{url} failed after {tries} tries: {last}")


def _hourly_frame(payload: dict, rename: dict) -> pd.DataFrame:
    hourly = payload.get("hourly") or {}
    if "time" not in hourly:
        raise RuntimeError(f"No hourly data in response: {str(payload)[:200]}")
    df = pd.DataFrame({"time": pd.to_datetime(hourly["time"])})
    for src, dst in rename.items():
        df[dst] = hourly.get(src)
    return df


def fetch_air_quality(lat: float, lon: float, start: str, end: str) -> pd.DataFrame:
    payload = _get(OPEN_METEO_AQ, {
        "latitude": lat, "longitude": lon,
        "hourly": ",".join(HOURLY_AQ_VARS),
        "start_date": start, "end_date": end,
        "timezone": "UTC",
    })
    return _hourly_frame(payload, {
        "pm2_5": "pm25", "pm10": "pm10", "nitrogen_dioxide": "no2",
        "sulphur_dioxide": "so2", "carbon_monoxide": "co", "ozone": "o3",
    })


def fetch_weather_archive(lat: float, lon: float, start: str, end: str) -> pd.DataFrame:
    payload = _get(OPEN_METEO_ARCHIVE, {
        "latitude": lat, "longitude": lon,
        "hourly": ",".join(HOURLY_WEATHER_VARS),
        "start_date": start, "end_date": end,
        "timezone": "UTC",
    })
    return _hourly_frame(payload, {
        "temperature_2m": "temperature", "relative_humidity_2m": "humidity",
        "wind_speed_10m": "wind_speed", "wind_direction_10m": "wind_dir",
        "precipitation": "rainfall", "surface_pressure": "pressure",
        "cloud_cover": "cloud_cover",
    })


def fetch_weather_forecast(lat: float, lon: float, days: int = 3) -> pd.DataFrame:
    payload = _get(OPEN_METEO_FORECAST, {
        "latitude": lat, "longitude": lon,
        "hourly": ",".join(HOURLY_WEATHER_VARS),
        "forecast_days": days, "past_days": 2, "timezone": "UTC",
    })
    return _hourly_frame(payload, {
        "temperature_2m": "temperature", "relative_humidity_2m": "humidity",
        "wind_speed_10m": "wind_speed", "wind_direction_10m": "wind_dir",
        "precipitation": "rainfall", "surface_pressure": "pressure",
        "cloud_cover": "cloud_cover",
    })


def fetch_aq_forecast(lat: float, lon: float, days: int = 3) -> pd.DataFrame:
    """CAMS forecast AQ - used only as a sanity-check feature, never as target."""
    payload = _get(OPEN_METEO_AQ, {
        "latitude": lat, "longitude": lon,
        "hourly": ",".join(HOURLY_AQ_VARS),
        "forecast_days": days, "past_days": 2, "timezone": "UTC",
    })
    return _hourly_frame(payload, {
        "pm2_5": "pm25", "pm10": "pm10", "nitrogen_dioxide": "no2",
        "sulphur_dioxide": "so2", "carbon_monoxide": "co", "ozone": "o3",
    })


# ---------------------------------------------------------------------------
# Misc
# ---------------------------------------------------------------------------


def now_utc() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


def daterange_days(start: str, end: str):
    s = datetime.strptime(start, "%Y-%m-%d").date()
    e = datetime.strptime(end, "%Y-%m-%d").date()
    while s <= e:
        yield s
        s += timedelta(days=1)


def json_safe(obj):
    """psycopg-friendly conversion for numpy scalars / NaN."""
    if isinstance(obj, dict):
        return {k: json_safe(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [json_safe(v) for v in obj]
    if isinstance(obj, (np.integer,)):
        return int(obj)
    if isinstance(obj, (np.floating,)):
        return None if np.isnan(obj) else float(obj)
    if isinstance(obj, float) and np.isnan(obj):
        return None
    return obj


def write_json(path: Path, obj) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w") as fh:
        json.dump(json_safe(obj), fh, indent=2)
