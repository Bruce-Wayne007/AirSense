"""Generate 48-hour forecasts + precomputed SHAP explanations, write to Postgres.

    python ml/predict.py                 # all areas
    python ml/predict.py --cities delhi  # subset

Runs offline (or in CI). The web app only reads the rows this script writes,
so requests never train or explain anything at runtime.
"""
from __future__ import annotations

import argparse
import json
import time

import lightgbm as lgb
import numpy as np
import pandas as pd
import shap

from common import (MODEL_DIR, ROOT, aqi_category, connect, fetch_weather_forecast,
                    log_job, load_config)
from features import (FEATURES, HORIZONS, build_features, load_calendar_frame,
                      load_fire_daily, load_panel)

MODEL_OUT = ROOT / "data" / "model"
FORECAST_HOURS = 48
EXPLAIN_KNOTS = [6, 24, 48]

PLAIN = {
    "aqi_now": "Air is already {v} AQI here, and pollution lingers.",
    "aqi_lag1": "The last hour was {v} AQI.",
    "aqi_lag3": "Three hours ago it was {v} AQI.",
    "aqi_lag6": "Six hours ago it was {v} AQI.",
    "aqi_lag12": "Twelve hours ago it was {v} AQI.",
    "aqi_lag24": "At this time yesterday AQI was {v}.",
    "aqi_lag48": "Two days ago at this hour AQI was {v}.",
    "aqi_roll6": "The last 6 hours averaged {v} AQI.",
    "aqi_roll24": "The past day averaged {v} AQI.",
    "aqi_roll72": "The past three days averaged {v} AQI.",
    "aqi_max24": "Today's peak reached {v} AQI.",
    "aqi_min24": "Today's cleanest hour was {v} AQI.",
    "aqi_std24": "Air quality has been swinging sharply today.",
    "aqi_delta1": "AQI moved {v} points in the last hour.",
    "aqi_delta24": "AQI is {v} points versus yesterday.",
    "pm25_now": "Fine particles are at {v} µg/m³.",
    "pm25_lag24": "Yesterday PM2.5 was {v} µg/m³.",
    "temp_now": "It is {v}°C right now.",
    "humidity_now": "Humidity is {v}%, which traps particles near the ground.",
    "wind_now": "Winds are {v} km/h right now.",
    "wind_dir_sin": "Wind direction is shifting pollution toward this area.",
    "wind_dir_cos": "Wind direction is shifting pollution toward this area.",
    "pressure_now": "Pressure is {v} hPa.",
    "rain_24h": "Only {v} mm of rain fell in the last day, so nothing has been washed out.",
    "temp_t": "It will be {v}°C at that hour.",
    "humidity_t": "Humidity will be {v}% then, encouraging particle build-up.",
    "wind_t": "Winds will be {v} km/h then.",
    "rain_t": "Rain of {v} mm is expected, which cleans the air.",
    "wind_dir_sin_t": "The forecast wind direction brings pollution from elsewhere.",
    "wind_dir_cos_t": "The forecast wind direction brings pollution from elsewhere.",
    "hour": "Traffic and temperature patterns at this hour matter.",
    "dow": "Weekday traffic patterns affect this hour.",
    "month": "This season's typical pollution levels matter.",
    "doy_sin": "Seasonal conditions are a factor.",
    "doy_cos": "Seasonal conditions are a factor.",
    "is_weekend": "Weekend activity patterns affect emissions.",
    "event_weight": "A festival or holiday period is raising emissions.",
    "is_festival": "A festival period is raising emissions.",
    "road_density": "This neighbourhood has {v} km of major road per km².",
    "traffic_index": "This is a busy, traffic-heavy neighbourhood.",
    "industrial_distance": "The nearest industrial area is {v} km away.",
    "industrial_share": "Industry covers {v}% of the local area.",
    "green_cover": "Green cover is only {v}% here, so little dust is absorbed.",
    "log_population": "This is a densely populated area.",
    "city_aqi_now": "Across the city the average is {v} AQI.",
    "area_vs_city": "This area is {v} points above the city average.",
    "fire_count_48h": "{v} crop or forest fires were detected within 200 km.",
    "fire_min_dist": "The nearest detected fire is {v} km away.",
}

FRIENDLY = {
    "aqi_now": "current air", "aqi_lag24": "yesterday's air", "wind_t": "forecast wind",
    "wind_now": "current wind", "humidity_now": "humidity", "humidity_t": "forecast humidity",
    "rain_t": "forecast rain", "rain_24h": "recent rain", "temp_t": "forecast temperature",
    "pm25_now": "PM2.5 level", "aqi_roll24": "daily average", "traffic_index": "traffic density",
    "road_density": "road density", "event_weight": "festival period", "city_aqi_now": "city average",
    "industrial_distance": "distance to industry", "green_cover": "green cover",
    "aqi_lag6": "morning air", "aqi_delta24": "24-hour trend", "wind_dir_cos_t": "wind direction",
    "wind_dir_sin_t": "wind direction", "pressure_now": "pressure",
}


def friendly_name(feature: str) -> str:
    return FRIENDLY.get(feature, feature.replace("_", " "))


def plain_reason(feature: str, value: float) -> str:
    template = PLAIN.get(feature, "This factor is influencing the forecast.")
    v = float(value) if value is not None and np.isfinite(value) else 0.0
    if feature in ("aqi_now", "aqi_lag1", "aqi_lag3", "aqi_lag6", "aqi_lag12", "aqi_lag24",
                   "aqi_lag48", "aqi_roll6", "aqi_roll24", "aqi_roll72", "aqi_max24",
                   "aqi_min24", "city_aqi_now", "pm25_now", "pm25_lag24", "industrial_share",
                   "green_cover", "pressure_now", "fire_count_48h"):
        v = round(v)
    elif feature in ("temp_now", "temp_t", "humidity_now", "humidity_t"):
        v = round(v)
    elif feature in ("aqi_delta1", "aqi_delta24", "area_vs_city"):
        v = round(v)
    else:
        v = round(v, 1)
    try:
        return template.format(v=v)
    except (ValueError, KeyError):
        return template


def load_models(prefix: str = "global") -> dict[int, lgb.Booster]:
    models = {}
    for h in HORIZONS:
        path = MODEL_DIR / f"{prefix}_h{h}.txt"
        if path.exists():
            models[h] = lgb.Booster(model_file=str(path))
    missing = [h for h in HORIZONS if h not in models]
    if missing:
        raise SystemExit(f"Missing {prefix} models for horizons {missing}. Run ml/train.py first.")
    return models


def get_area_history(conn, area_id: int, hours: int = 96) -> pd.DataFrame:
    return pd.read_sql(
        """SELECT r.timestamp, r.aqi, r.pm25, w.temperature, w.humidity, w.wind_speed,
                  w.wind_dir, w.rainfall, w.pressure, w.cloud_cover
           FROM air_readings r
           LEFT JOIN weather w ON w.area_id = r.area_id AND w.timestamp = r.timestamp
           WHERE r.area_id = %(area_id)s AND r.timestamp > now() - (%(hours)s || ' hours')::interval
           ORDER BY r.timestamp""",
        conn, params={"area_id": area_id, "hours": hours},
    )


def build_forecast_matrix(base: pd.Series, wx: pd.DataFrame,
                          target_times: list[pd.Timestamp]) -> pd.DataFrame:
    """One row per target hour: issue-time features + forecast weather at t+h."""
    rows = []
    for t in target_times:
        row = {f: base.get(f, np.nan) for f in FEATURES}
        match = wx.index[wx.index <= t]
        if len(match):
            w = wx.loc[match[-1]]
            row["temp_t"] = w["temperature"]
            row["humidity_t"] = w["humidity"]
            row["wind_t"] = w["wind_speed"]
            row["rain_t"] = w["rainfall"]
            wd = w["wind_dir"] if pd.notna(w["wind_dir"]) else 0
            row["wind_dir_sin_t"] = np.sin(np.radians(wd))
            row["wind_dir_cos_t"] = np.cos(np.radians(wd))
        rows.append(row)
    return pd.DataFrame(rows, columns=FEATURES)


def interpolate(values: dict[int, float], h: int) -> float:
    knots = sorted(values)
    if h <= knots[0]:
        return values[knots[0]]
    if h >= knots[-1]:
        return values[knots[-1]]
    lo = max(k for k in knots if k <= h)
    hi = min(k for k in knots if k >= h)
    if lo == hi:
        return values[lo]
    w = (np.log(h) - np.log(lo)) / (np.log(hi) - np.log(lo))
    return float((1 - w) * values[lo] + w * values[hi])


def nearest_knot(h: int) -> int:
    return min(HORIZONS, key=lambda k: abs(k - h))


def conformal_offsets(conformal: dict, h: int, city: str) -> tuple[float, float]:
    def at(key_h: str) -> tuple[float, float]:
        block = conformal.get(key_h) or {}
        pair = block.get(city) or block.get("global") or (-30.0, 30.0)
        return float(pair[0]), float(pair[1])

    lo = max(k for k in HORIZONS if k <= h) if h >= min(HORIZONS) else min(HORIZONS)
    hi = min(k for k in HORIZONS if k >= h) if h <= max(HORIZONS) else max(HORIZONS)
    if lo == hi:
        return at(str(lo))
    a, b = at(str(lo)), at(str(hi))
    w = (h - lo) / (hi - lo)
    return (a[0] * (1 - w) + b[0] * w, a[1] * (1 - w) + b[1] * w)


def load_area_meta(conn, city_ids):
    with conn.cursor() as cur:
        cur.execute("""SELECT area_id, city_id, name, latitude, longitude FROM areas
                       WHERE city_id = ANY(%s) ORDER BY area_id""", (city_ids,))
        cols = ["area_id", "city_id", "name", "latitude", "longitude"]
        return {r[0]: dict(zip(cols, r)) for r in cur.fetchall()}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cities", default="")
    args = ap.parse_args()

    cfg = load_config()
    wanted = [s for s in args.cities.split(",") if s] or [c["id"] for c in cfg["cities"]]
    conn = connect()
    models = load_models("global")
    try:
        pm_models = load_models("global_pm25")
    except SystemExit:
        pm_models = {}
        print("  (no PM2.5 models found - PM2.5 forecasts will be omitted)")
    conformal = json.loads((MODEL_OUT / "metrics.json").read_text()).get("conformal", {})
    explainers = {h: shap.TreeExplainer(models[h]) for h in EXPLAIN_KNOTS}

    panel = load_panel(conn, wanted)
    feat = build_features(panel, load_calendar_frame(conn), load_fire_daily(conn))
    meta = load_area_meta(conn, wanted)
    print(f"predicting for {len(meta)} areas")

    rows, explanations = [], []
    t0 = time.time()

    for i, (area_id, info) in enumerate(meta.items(), 1):
        hist = get_area_history(conn, area_id)
        if hist.empty:
            continue
        hist["timestamp"] = pd.to_datetime(hist["timestamp"], utc=True)
        valid = hist[hist["aqi"].notna()]
        if valid.empty:
            continue
        issue_ts = valid["timestamp"].iloc[-1].floor("h")

        wx = fetch_weather_forecast(info["latitude"], info["longitude"], days=3)
        wx["time"] = pd.to_datetime(wx["time"], utc=True)
        wx = wx.set_index("time").sort_index()

        target_times = [issue_ts + pd.Timedelta(hours=h) for h in range(1, FORECAST_HOURS + 1)]
        base_rows = feat[(feat["area_id"] == area_id) & (feat["timestamp"] == issue_ts)]
        base = (base_rows if not base_rows.empty else feat[feat["area_id"] == area_id].tail(1)).iloc[-1]

        X = build_forecast_matrix(base, wx, target_times)
        knot_preds = {h: models[h].predict(X) for h in HORIZONS}
        pm_preds = {h: pm_models[h].predict(X) for h in HORIZONS} if pm_models else None

        for h in range(1, FORECAST_HOURS + 1):
            pred = interpolate({k: float(v[h - 1]) for k, v in knot_preds.items()}, h)
            lo_off, hi_off = conformal_offsets(conformal, h, info["city_id"])
            lo = max(0.0, pred + lo_off)
            hi = min(500.0, max(pred + hi_off, lo + 5))
            pm = None
            if pm_preds:
                pm = round(max(0.0, interpolate({k: float(v[h - 1]) for k, v in pm_preds.items()}, h)), 1)
            rows.append((area_id, issue_ts.to_pydatetime(), target_times[h - 1].to_pydatetime(),
                         h, round(float(np.clip(pred, 0, 500)), 1), round(lo, 1), round(hi, 1),
                         pm, aqi_category(pred), f"global-lgbm-h{nearest_knot(h)}", False))

        # SHAP explanations for the 6 / 24 / 48 h points
        for h in EXPLAIN_KNOTS:
            idx = h - 1
            sv = explainers[h].shap_values(X)
            contrib = pd.Series(sv[idx], index=FEATURES).sort_values(key=abs, ascending=False)
            for rank, (name, value) in enumerate(contrib.head(3).items(), 1):
                explanations.append((area_id, issue_ts.to_pydatetime(),
                                     target_times[idx].to_pydatetime(),
                                     rank, name, plain_reason(name, float(X.iloc[idx][name])),
                                     float(value)))

        if i % 10 == 0:
            print(f"  {i}/{len(meta)} areas ({time.time() - t0:.0f}s)", flush=True)

    n = write_forecasts(conn, rows, explanations)
    print(f"wrote {n} forecast rows and {len(explanations)} explanations in {time.time() - t0:.0f}s")
    log_job(conn, "predict", "success", n, f"{len(meta)} areas")
    conn.close()


def write_forecasts(conn, rows, explanations) -> int:
    issues = sorted({(r[0], r[1]) for r in rows})
    with conn.cursor() as cur:
        for area_id, issued_at in issues:
            cur.execute("DELETE FROM forecasts WHERE area_id=%s AND issued_at=%s", (area_id, issued_at))
        with cur.copy("""COPY forecasts (area_id, issued_at, target_time, horizon_hours, predicted_aqi,
                          lower_bound, upper_bound, predicted_pm25, category, model_version, is_stale)
                         FROM STDIN""") as cp:
            for r in rows:
                cp.write_row(r)

        for area_id, issued_at, target_time, rank, name, reason, impact in explanations:
            cur.execute("""INSERT INTO forecast_explanations
                             (forecast_id, rank, driver_name, plain_english_reason, impact_value)
                           SELECT forecast_id, %s, %s, %s, %s FROM forecasts
                           WHERE area_id=%s AND issued_at=%s AND target_time=%s""",
                        (rank, name, reason, round(impact, 2), area_id, issued_at, target_time))

        # retain only the three latest issues per area
        cur.execute("""
            DELETE FROM forecasts f USING (
              SELECT area_id, issued_at,
                     row_number() OVER (PARTITION BY area_id ORDER BY issued_at DESC) AS rn
              FROM (SELECT DISTINCT area_id, issued_at FROM forecasts) d
            ) old
            WHERE f.area_id = old.area_id AND f.issued_at = old.issued_at AND old.rn > 3
        """)
    conn.commit()
    return len(rows)


if __name__ == "__main__":
    main()
