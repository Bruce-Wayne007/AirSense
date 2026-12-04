/**
 * TypeScript mirror of ml/features.py.
 *
 * Only the feature values needed at inference time are built here: the
 * "now" block at the issue hour plus the forecast weather at each target
 * hour. tests/parity.test.mjs compares the output with the Python pipeline.
 */
import type { FeatureSpec } from "./model";

export interface HistoryRow {
  t: number;               // epoch ms
  aqi: number | null;
  pm25: number | null;
  temperature: number | null;
  humidity: number | null;
  wind_speed: number | null;
  wind_dir: number | null;
  rainfall: number | null;
  pressure: number | null;
}

export interface StaticFeatures {
  road_density: number;
  traffic_index: number;
  industrial_distance: number;
  industrial_share: number;
  green_cover: number;
  log_population: number;
}

export interface CalendarInfo {
  event_weight: number;
  is_festival: number;
}

export interface WeatherPoint {
  t: number;
  temperature: number | null;
  humidity: number | null;
  wind_speed: number | null;
  wind_dir: number | null;
  rainfall: number | null;
}

const nan = (v: number | null | undefined): number =>
  v === null || v === undefined || Number.isNaN(v) ? NaN : v;

function windowValues(rows: HistoryRow[], field: keyof HistoryRow, size: number): number[] {
  const out: number[] = [];
  for (let i = Math.max(0, rows.length - size); i < rows.length; i++) {
    out.push(nan(rows[i][field] as number | null));
  }
  return out;
}

function mean(vals: number[], minCount: number): number {
  const v = vals.filter((x) => Number.isFinite(x));
  return v.length >= minCount ? v.reduce((a, b) => a + b, 0) / v.length : NaN;
}

function maxOf(vals: number[], minCount: number): number {
  const v = vals.filter((x) => Number.isFinite(x));
  return v.length >= minCount ? Math.max(...v) : NaN;
}

function minOf(vals: number[], minCount: number): number {
  const v = vals.filter((x) => Number.isFinite(x));
  return v.length >= minCount ? Math.min(...v) : NaN;
}

function stdOf(vals: number[], minCount: number): number {
  const v = vals.filter((x) => Number.isFinite(x));
  if (v.length < minCount) return NaN;
  const m = v.reduce((a, b) => a + b, 0) / v.length;
  const ss = v.reduce((a, b) => a + (b - m) ** 2, 0);
  return Math.sqrt(ss / (v.length - 1));
}

function sumOf(vals: number[], minCount: number): number {
  const v = vals.filter((x) => Number.isFinite(x));
  return v.length >= minCount ? v.reduce((a, b) => a + b, 0) : NaN;
}

function dayOfYear(ms: number): number {
  const d = new Date(ms);
  const start = Date.UTC(d.getUTCFullYear(), 0, 0);
  return Math.floor((ms - start) / 864e5);
}

/** Features at the issue hour (the last row of `history`). */
export function baseFeatures(
  history: HistoryRow[],
  stat: StaticFeatures,
  cal: CalendarInfo,
  cityAqiNow: number,
): Record<string, number> {
  if (!history.length) throw new Error("empty history");
  const last = history[history.length - 1];
  const at = (lag: number) =>
    history.length > lag ? nan(history[history.length - 1 - lag].aqi) : NaN;

  const aqi = nan(last.aqi);
  const dow = (new Date(last.t).getUTCDay() + 6) % 7; // Monday = 0
  const doy = dayOfYear(last.t);

  return {
    aqi_now: aqi,
    aqi_lag1: at(1),
    aqi_lag3: at(3),
    aqi_lag6: at(6),
    aqi_lag12: at(12),
    aqi_lag24: at(24),
    aqi_lag48: at(48),
    aqi_roll6: mean(windowValues(history, "aqi", 6), 2),
    aqi_roll24: mean(windowValues(history, "aqi", 24), 8),
    aqi_roll72: mean(windowValues(history, "aqi", 72), 24),
    aqi_max24: maxOf(windowValues(history, "aqi", 24), 8),
    aqi_min24: minOf(windowValues(history, "aqi", 24), 8),
    aqi_std24: stdOf(windowValues(history, "aqi", 24), 8),
    aqi_delta1: aqi - at(1),
    aqi_delta24: aqi - at(24),
    pm25_now: nan(last.pm25),
    pm25_lag24: history.length > 24 ? nan(history[history.length - 25].pm25) : NaN,
    temp_now: nan(last.temperature),
    humidity_now: nan(last.humidity),
    wind_now: nan(last.wind_speed),
    wind_dir_sin: Math.sin((Math.PI / 180) * (nan(last.wind_dir) || 0)),
    wind_dir_cos: Math.cos((Math.PI / 180) * (nan(last.wind_dir) || 0)),
    pressure_now: nan(last.pressure),
    rain_24h: sumOf(windowValues(history, "rainfall", 24), 6),
    hour: new Date(last.t).getUTCHours(),
    dow,
    month: new Date(last.t).getUTCMonth() + 1,
    doy_sin: Math.sin((2 * Math.PI * doy) / 365.25),
    doy_cos: Math.cos((2 * Math.PI * doy) / 365.25),
    is_weekend: dow >= 5 ? 1 : 0,
    event_weight: cal.event_weight,
    is_festival: cal.is_festival,
    road_density: stat.road_density,
    traffic_index: stat.traffic_index,
    industrial_distance: stat.industrial_distance,
    industrial_share: stat.industrial_share,
    green_cover: stat.green_cover,
    log_population: stat.log_population,
    city_aqi_now: cityAqiNow,
    area_vs_city: aqi - cityAqiNow,
    fire_count_48h: 0,
    fire_min_dist: 200,
  };
}

/** 48 rows: base features + forecast weather at each target hour. */
export function forecastMatrix(
  base: Record<string, number>,
  weather: WeatherPoint[],
  targetTimes: number[],
  spec: FeatureSpec,
): number[][] {
  return targetTimes.map((t) => {
    let w: WeatherPoint | undefined;
    for (const p of weather) {
      if (p.t <= t) w = p;
      else break;
    }
    const row = { ...base };
    if (w) {
      row.temp_t = nan(w.temperature);
      row.humidity_t = nan(w.humidity);
      row.wind_t = nan(w.wind_speed);
      row.rain_t = nan(w.rainfall);
      const dir = nan(w.wind_dir) || 0;
      row.wind_dir_sin_t = Math.sin((Math.PI / 180) * dir);
      row.wind_dir_cos_t = Math.cos((Math.PI / 180) * dir);
    }
    return spec.features.map((f) => {
      const v = row[f];
      return v === undefined ? NaN : v;
    });
  });
}
