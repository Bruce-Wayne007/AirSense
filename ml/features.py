"""Feature engineering shared by training, evaluation and inference.

The exact same feature list is exported to the web app (data/model/features.json)
so the TypeScript predictor used by the cron refresh builds identical vectors.
Any change here must be mirrored in app/src/lib/model.ts - tests/test_parity.py
checks that both produce the same prediction for the same row.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

FEATURES = [
    # air quality history (known at issue time)
    "aqi_now", "aqi_lag1", "aqi_lag3", "aqi_lag6", "aqi_lag12", "aqi_lag24",
    "aqi_lag48", "aqi_roll6", "aqi_roll24", "aqi_roll72", "aqi_max24",
    "aqi_min24", "aqi_std24", "aqi_delta1", "aqi_delta24",
    "pm25_now", "pm25_lag24",
    # weather now
    "temp_now", "humidity_now", "wind_now", "wind_dir_sin", "wind_dir_cos",
    "pressure_now", "rain_24h",
    # weather at the target hour (forecast in production)
    "temp_t", "humidity_t", "wind_t", "rain_t", "wind_dir_sin_t", "wind_dir_cos_t",
    # calendar / time
    "hour", "dow", "month", "doy_sin", "doy_cos", "is_weekend",
    "event_weight", "is_festival",
    # static area features
    "road_density", "traffic_index", "industrial_distance", "industrial_share",
    "green_cover", "log_population",
    # city context
    "city_aqi_now", "area_vs_city",
    # fires (0 when NASA FIRMS key is not configured - see README)
    "fire_count_48h", "fire_min_dist",
]

TARGET = "aqi"
# Direct models are trained at these knots; intermediate hours are obtained by
# linear interpolation in log-horizon space (see ml/predict.py and
# app/src/lib/model.ts, which implements the same rule).
HORIZONS = [1, 6, 12, 24, 36, 48]
# Horizons that are evaluated and reported separately (the product spec).
EVAL_HORIZONS = [6, 24, 48]


def load_panel(conn, city_ids: list[str] | None = None) -> pd.DataFrame:
    """Hourly panel: one row per area-hour with AQ, weather and static features."""
    where = "WHERE a.city_id = ANY(%s)" if city_ids else ""
    params = (city_ids,) if city_ids else ()
    sql = f"""
        SELECT a.area_id, a.city_id, a.name AS area_name, a.latitude, a.longitude,
               r.timestamp,
               r.aqi, r.pm25, r.pm10, r.no2, r.so2, r.o3, r.is_estimated,
               w.temperature, w.humidity, w.wind_speed, w.wind_dir, w.rainfall,
               w.pressure, w.cloud_cover,
               f.road_density, f.traffic_index, f.industrial_distance_km,
               f.industrial_share_pct, f.green_cover_pct, f.population_density
        FROM areas a
        JOIN air_readings r ON r.area_id = a.area_id
        LEFT JOIN weather w ON w.area_id = r.area_id AND w.timestamp = r.timestamp
        LEFT JOIN area_features f ON f.area_id = a.area_id
        {where}
        ORDER BY a.area_id, r.timestamp
    """
    df = pd.read_sql(sql, conn, params=params)
    df["timestamp"] = pd.to_datetime(df["timestamp"], utc=True)
    return df


def load_calendar_frame(conn) -> pd.DataFrame:
    sql = "SELECT date, city_id, type, impact_weight FROM calendar_events"
    df = pd.read_sql(sql, conn)
    df["date"] = pd.to_datetime(df["date"]).dt.date
    return df


def load_fire_daily(conn) -> pd.DataFrame:
    """Fires within 200 km, aggregated per city-day."""
    sql = """
        SELECT city_id, date_trunc('day', timestamp)::date AS date,
               count(*) AS fire_count, min(distance_km) AS fire_min_dist
        FROM fire_events GROUP BY 1, 2
    """
    return pd.read_sql(sql, conn)


def _add_calendar(df: pd.DataFrame, cal: pd.DataFrame) -> pd.DataFrame:
    d = df.copy()
    d["date"] = d["timestamp"].dt.date
    d["event_weight"] = 0.0
    d["is_festival"] = 0
    for (city_id, date), grp in cal.groupby(["city_id", "date"], dropna=False):
        mask = d["date"] == date
        if city_id is not None and not pd.isna(city_id):
            mask &= d["city_id"] == city_id
        d.loc[mask, "event_weight"] = d.loc[mask, "event_weight"] + grp["impact_weight"].sum()
        if (grp["type"] == "festival").any():
            d.loc[mask, "is_festival"] = 1
    return d.drop(columns=["date"])


def build_features(panel: pd.DataFrame, cal: pd.DataFrame | None = None,
                   fires: pd.DataFrame | None = None) -> pd.DataFrame:
    """Return the panel with FEATURES plus one target column per horizon."""
    d = panel.sort_values(["area_id", "timestamp"]).copy()
    numeric = ["aqi", "pm25", "pm10", "no2", "so2", "o3", "temperature", "humidity",
               "wind_speed", "wind_dir", "rainfall", "pressure", "cloud_cover",
               "road_density", "traffic_index", "industrial_distance_km",
               "industrial_share_pct", "green_cover_pct", "population_density"]
    for col in numeric:
        if col in d:
            d[col] = pd.to_numeric(d[col], errors="coerce").astype("float64")
    g = d.groupby("area_id", sort=False)

    # --- air quality history ------------------------------------------------
    d["aqi_now"] = d["aqi"]
    for lag in (1, 3, 6, 12, 24, 48):
        d[f"aqi_lag{lag}"] = g["aqi"].shift(lag)
    for win in (6, 24, 72):
        d[f"aqi_roll{win}"] = g["aqi"].transform(lambda s: s.rolling(win, min_periods=win // 3).mean())
    d["aqi_max24"] = g["aqi"].transform(lambda s: s.rolling(24, min_periods=8).max())
    d["aqi_min24"] = g["aqi"].transform(lambda s: s.rolling(24, min_periods=8).min())
    d["aqi_std24"] = g["aqi"].transform(lambda s: s.rolling(24, min_periods=8).std())
    d["aqi_delta1"] = d["aqi"] - d["aqi_lag1"]
    d["aqi_delta24"] = d["aqi"] - d["aqi_lag24"]
    d["pm25_now"] = d["pm25"]
    d["pm25_lag24"] = g["pm25"].shift(24)

    # --- weather now --------------------------------------------------------
    d["temp_now"] = d["temperature"]
    d["humidity_now"] = d["humidity"]
    d["wind_now"] = d["wind_speed"]
    d["pressure_now"] = d["pressure"]
    d["wind_dir_sin"] = np.sin(np.radians(d["wind_dir"].fillna(0)))
    d["wind_dir_cos"] = np.cos(np.radians(d["wind_dir"].fillna(0)))
    d["rain_24h"] = g["rainfall"].transform(lambda s: s.rolling(24, min_periods=6).sum())

    # --- calendar / time ----------------------------------------------------
    ts = d["timestamp"]
    d["hour"] = ts.dt.hour
    d["dow"] = ts.dt.dayofweek
    d["month"] = ts.dt.month
    doy = ts.dt.dayofyear
    d["doy_sin"] = np.sin(2 * np.pi * doy / 365.25)
    d["doy_cos"] = np.cos(2 * np.pi * doy / 365.25)
    d["is_weekend"] = (d["dow"] >= 5).astype("int8")
    if cal is not None:
        d = _add_calendar(d, cal)
    else:
        d["event_weight"] = 0.0
        d["is_festival"] = 0

    # --- static area features ----------------------------------------------
    d["road_density"] = d["road_density"].fillna(d["road_density"].median())
    d["traffic_index"] = d["traffic_index"].fillna(d["traffic_index"].median())
    d["industrial_distance"] = d["industrial_distance_km"].fillna(15.0)
    d["industrial_share"] = d["industrial_share_pct"].fillna(0.0)
    d["green_cover"] = d["green_cover_pct"].fillna(0.0)
    pop = d["population_density"].clip(lower=0)          # WorldPop nodata is negative
    d["log_population"] = np.log1p(pop.fillna(pop.median()))

    # --- city context -------------------------------------------------------
    city_now = d.groupby(["city_id", "timestamp"])["aqi"].transform("mean")
    d["city_aqi_now"] = city_now
    d["area_vs_city"] = d["aqi"] - city_now

    # --- fires --------------------------------------------------------------
    if fires is not None and len(fires):
        d["date"] = ts.dt.date
        d = d.merge(fires, left_on=["city_id", "date"], right_on=["city_id", "date"], how="left")
        d = d.drop(columns=["date"])
        # fires are cumulative over the previous 48 h
        d["fire_count_48h"] = (d.groupby("area_id", sort=False)["fire_count"]
                                .transform(lambda s: s.fillna(0).rolling(2, min_periods=1).sum()))
        d["fire_min_dist"] = d.groupby("area_id", sort=False)["fire_min_dist"].transform(
            lambda s: s.fillna(200).rolling(2, min_periods=1).min())
    else:
        d["fire_count_48h"] = 0.0
        d["fire_min_dist"] = 200.0

    # --- targets ------------------------------------------------------------
    for h in HORIZONS:
        d[f"target_aqi_{h}"] = g["aqi"].shift(-h)
        d[f"target_pm25_{h}"] = g["pm25"].shift(-h)
        # weather at the target hour (known from the forecast in production)
        d[f"temp_t_{h}"] = g["temperature"].shift(-h)
        d[f"humidity_t_{h}"] = g["humidity"].shift(-h)
        d[f"wind_t_{h}"] = g["wind_speed"].shift(-h)
        d[f"rain_t_{h}"] = g["rainfall"].shift(-h)
        wdir = g["wind_dir"].shift(-h)
        d[f"wdir_sin_t_{h}"] = np.sin(np.radians(wdir.fillna(0)))
        d[f"wdir_cos_t_{h}"] = np.cos(np.radians(wdir.fillna(0)))

    d["is_festival"] = d["is_festival"].astype("int8")
    return d


def horizon_frame(feat: pd.DataFrame, h: int) -> pd.DataFrame:
    """Project the generic frame onto one horizon's feature/target columns."""
    d = feat.copy()
    d["temp_t"] = d[f"temp_t_{h}"]
    d["humidity_t"] = d[f"humidity_t_{h}"]
    d["wind_t"] = d[f"wind_t_{h}"]
    d["rain_t"] = d[f"rain_t_{h}"]
    d["wind_dir_sin_t"] = d[f"wdir_sin_t_{h}"]
    d["wind_dir_cos_t"] = d[f"wdir_cos_t_{h}"]
    d["target"] = d[f"target_aqi_{h}"]
    d["target_pm25"] = d[f"target_pm25_{h}"]
    return d
