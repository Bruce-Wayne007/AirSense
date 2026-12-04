/**
 * Vercel Cron entry point (daily on the Hobby plan; every 15 min on Pro).
 *
 * One run does four light steps inside the 300 s Hobby function budget:
 *
 * 1. **Nowcast ingest** - pulls the last 3 days of hourly pollutant values
 *    from Open-Meteo's CAMS air-quality feed for every neighbourhood, turns
 *    them into CPCB AQI with the same rolling-window rules as the offline
 *    pipeline and appends any *new* hours to `air_readings`
 *    (source `open-meteo-cams-nowcast`; existing rows are never overwritten).
 * 2. **Weather** - pulls a fresh 3-day weather forecast per area.
 * 3. **Forecast** - re-runs the exported LightGBM trees in-process (there is
 *    no Python runtime on Vercel) for the 48 hourly targets.
 * 4. **Explanations** - copies the offline SHAP explanations forward by
 *    horizon so every issue has its top-3 drivers.
 *
 * If step 1 cannot reach the API (or returns nothing new) the job still
 * produces a forecast from the newest observations in Postgres. When those
 * are older than `STALE_AFTER_HOURS` the history is shifted forward by whole
 * days (so the hour-of-day and weekday profile stays aligned) and every row
 * is written with `is_stale = true`, which the UI shows as a "stale" badge.
 *
 * Authentication: Vercel sends `Authorization: Bearer $CRON_SECRET`.
 */
import { computeAqi, type PollutantRow } from "@/lib/aqi";
import { db } from "@/lib/db";
import { baseFeatures, forecastMatrix, type HistoryRow, type WeatherPoint } from "@/lib/features";
import { forecastCurve, spec } from "@/lib/model";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const AQ_URL = "https://air-quality-api.open-meteo.com/v1/air-quality";
const WEATHER_URL = "https://api.open-meteo.com/v1/forecast";
const AQ_VARS = [
  "pm2_5", "pm10", "nitrogen_dioxide", "sulphur_dioxide", "carbon_monoxide", "ozone",
];
const WEATHER_VARS = [
  "temperature_2m", "relative_humidity_2m", "wind_speed_10m",
  "wind_direction_10m", "precipitation", "surface_pressure",
];
/** Observations older than this are treated as stale (daily cron = 24 h gap). */
const STALE_AFTER_HOURS = 3;
/** How far back the nowcast ingest writes (also bounds rows per run). */
const NOWCAST_HOURS = 72;

function authorised(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const header = request.headers.get("authorization") ?? "";
  return header === `Bearer ${secret}`;
}

/** postgres.js rejects `undefined` and NaN; normalise them to NULL. */
const cell = (v: unknown): unknown =>
  v === undefined || (typeof v === "number" && !Number.isFinite(v)) ? null : v;

/**
 * postgres.js bulk inserts. Rows are passed as objects (array-of-arrays hits a
 * helper bug in postgres.js 3.4 where spread columns are treated as
 * undefined). `undefined`/NaN are converted to NULL first.
 */
const toObjects = (rows: unknown[][], cols: string[]) =>
  rows.map((r) => Object.fromEntries(cols.map((c, i) => [c, cell(r[i])])));

const num = (v: unknown): number | null =>
  v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v);

interface AqPoint extends PollutantRow {
  t: number;
}

/** GET JSON with retry + backoff (Open-Meteo rate-limits bursts). */
async function fetchJson(url: URLSearchParams | string, tries = 4): Promise<unknown> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < tries; attempt++) {
    const res = await fetch(String(url), { next: { revalidate: 0 } });
    if (res.ok) return res.json();
    lastError = new Error(`Open-Meteo ${res.status}`);
    // 429 = too many requests; give the quota time to reset.
    await new Promise((r) => setTimeout(r, 800 * 2 ** attempt));
  }
  throw lastError;
}

async function fetchAq(lat: number, lon: number): Promise<AqPoint[]> {
  const params = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    hourly: AQ_VARS.join(","),
    past_days: "3",
    forecast_days: "0",
    timezone: "UTC",
  });
  const json = (await fetchJson(`${AQ_URL}?${params}`)) as {
    hourly: Record<string, (number | string | null)[]>;
  };
  const time = json.hourly.time as string[];
  const col = (name: string) => json.hourly[name] as (number | null)[];
  return time.map((t, i) => ({
    t: Date.parse(`${t}Z`),
    pm25: num(col("pm2_5")[i]),
    pm10: num(col("pm10")[i]),
    no2: num(col("nitrogen_dioxide")[i]),
    so2: num(col("sulphur_dioxide")[i]),
    // Open-Meteo returns CO in µg/m³; CPCB breakpoints are in mg/m³.
    co: num(col("carbon_monoxide")[i]) === null ? null : (num(col("carbon_monoxide")[i]) as number) / 1000,
    o3: num(col("ozone")[i]),
  }));
}

async function fetchWeather(lat: number, lon: number): Promise<WeatherPoint[]> {
  const params = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    hourly: WEATHER_VARS.join(","),
    forecast_days: "3",
    past_days: "1",
    timezone: "UTC",
  });
  const json = (await fetchJson(`${WEATHER_URL}?${params}`)) as {
    hourly: Record<string, (number | string)[]>;
  };
  const time = json.hourly.time as string[];
  const col = (name: string) => json.hourly[name] as (number | null)[];
  return time.map((t, i) => ({
    t: Date.parse(`${t}Z`),
    temperature: col("temperature_2m")[i],
    humidity: col("relative_humidity_2m")[i],
    wind_speed: col("wind_speed_10m")[i],
    wind_dir: col("wind_direction_10m")[i],
    rainfall: col("precipitation")[i],
  }));
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const i = cursor++;
      out[i] = await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

export async function GET(request: Request) {
  if (!authorised(request)) {
    return Response.json({ ok: false, error: "Unauthorised" }, { status: 401 });
  }
  const started = Date.now();
  const sql = db();

  const [run] = await sql`
    INSERT INTO job_runs (job_name, status) VALUES ('refresh', 'running')
    RETURNING run_id`;

  try {
    const areas = await sql`
      SELECT a.area_id, a.city_id, a.name, a.latitude, a.longitude,
             (SELECT s.station_id FROM stations s WHERE s.area_id = a.area_id LIMIT 1) AS station_id,
             coalesce(f.road_density, 6) AS road_density,
             coalesce(f.traffic_index, 14) AS traffic_index,
             coalesce(f.industrial_distance_km, 15) AS industrial_distance,
             coalesce(f.industrial_share_pct, 0) AS industrial_share,
             coalesce(f.green_cover_pct, 0) AS green_cover,
             ln(1 + greatest(coalesce(f.population_density, 5000), 0)) AS log_population
      FROM areas a LEFT JOIN area_features f USING (area_id)
      ORDER BY a.area_id`;

    // ---------------------------------------------------------------- step 1
    // Nowcast ingest. Failures are tolerated: we still forecast from history.
    let nowcastRows = 0;
    let nowcastError: string | null = null;
    try {
      const feeds = await mapLimit(areas, 8, (a) =>
        fetchAq(Number(a.latitude), Number(a.longitude)),
      );
      const cutoff = Date.now() - NOWCAST_HOURS * 36e5;
      const inserts: unknown[][] = [];
      feeds.forEach((points, idx) => {
        const area = areas[idx];
        if (!area.station_id) return;
        const chron = points.filter((p) => p.t >= cutoff - 30 * 36e5);
        chron.forEach((p, i) => {
          if (p.t < cutoff) return;
          // AQI needs the preceding 24 h, so feed the whole rolling window.
          const { aqi, dominant } = computeAqi(chron.slice(0, i + 1));
          inserts.push([
            area.station_id, Number(area.area_id), new Date(p.t),
            p.pm25, p.pm10, p.no2, p.so2, p.co, p.o3,
            Number.isFinite(aqi) ? aqi : null, dominant, false,
            "open-meteo-cams-nowcast",
          ]);
        });
      });
      if (inserts.length) {
        // Existing (historical) rows are never touched: only new hours land.
        await sql`
          INSERT INTO air_readings ${sql(toObjects(inserts, [
            "station_id", "area_id", "timestamp", "pm25", "pm10",
            "no2", "so2", "co", "o3", "aqi", "dominant_pollutant", "is_estimated", "source",
          ]) as never)}
          ON CONFLICT (area_id, timestamp) DO NOTHING`;
        nowcastRows = inserts.length;
      }
    } catch (error) {
      nowcastError = error instanceof Error ? error.message : String(error);
    }

    // ---------------------------------------------------------------- step 2
    const history = await sql`
      SELECT r.area_id, r.timestamp, r.aqi, r.pm25,
             w.temperature, w.humidity, w.wind_speed, w.wind_dir, w.rainfall, w.pressure
      FROM air_readings r
      LEFT JOIN weather w ON w.area_id = r.area_id AND w.timestamp = r.timestamp
      WHERE r.timestamp > now() - interval '5 days'
      ORDER BY r.area_id, r.timestamp`;

    const cityAqi = await sql`
      SELECT a.city_id, avg(l.aqi) AS aqi FROM areas a
      JOIN latest_readings l USING (area_id) GROUP BY a.city_id`;
    const cityMean = new Map<string, number>(
      cityAqi.map((r) => [r.city_id as string, Number(r.aqi)]),
    );

    const byArea = new Map<number, HistoryRow[]>();
    for (const r of history) {
      const id = Number(r.area_id);
      const list = byArea.get(id) ?? [];
      list.push({
        t: new Date(r.timestamp).getTime(),
        aqi: r.aqi === null ? null : Number(r.aqi),
        pm25: r.pm25 === null ? null : Number(r.pm25),
        temperature: r.temperature === null ? null : Number(r.temperature),
        humidity: r.humidity === null ? null : Number(r.humidity),
        wind_speed: r.wind_speed === null ? null : Number(r.wind_speed),
        wind_dir: r.wind_dir === null ? null : Number(r.wind_dir),
        rainfall: r.rainfall === null ? null : Number(r.rainfall),
        pressure: r.pressure === null ? null : Number(r.pressure),
      });
      byArea.set(id, list);
    }

    const calendars = await sql`
      SELECT city_id, date, sum(impact_weight) AS weight,
             max(CASE WHEN type = 'festival' THEN 1 ELSE 0 END) AS festival
      FROM calendar_events GROUP BY city_id, date`;
    const calByKey = new Map<string, { weight: number; festival: number }>();
    for (const c of calendars) {
      calByKey.set(`${c.city_id ?? "*"}|${new Date(c.date).toISOString().slice(0, 10)}`, {
        weight: Number(c.weight), festival: Number(c.festival),
      });
    }

    // Weather is fetched once per city (all neighbourhoods in a city share the
    // same regional forecast), which keeps the job well inside Open-Meteo's
    // free-tier request budget. A failure leaves that city without forecast
    // weather; the features then fall back to the last observed values.
    const cities = await sql`SELECT city_id, latitude, longitude FROM cities ORDER BY city_id`;
    const weatherByCity = new Map<string, WeatherPoint[]>();
    await mapLimit(cities, 4, async (c) => {
      try {
        weatherByCity.set(
          c.city_id as string,
          await fetchWeather(Number(c.latitude), Number(c.longitude)),
        );
      } catch {
        weatherByCity.set(c.city_id as string, []);
      }
    });

    // ---------------------------------------------------------------- step 3
    const rows: unknown[][] = [];
    const issues: { area: number; issued: Date }[] = [];
    const featureSpec = spec();
    const nowMs = Date.now();
    let staleAreas = 0;
    let oldestObservationHours = 0;

    areas.forEach((area, idx) => {
      const areaId = Number(area.area_id);
      const hist = byArea.get(areaId) ?? [];
      const valid = hist.filter((h) => Number.isFinite(h.aqi));
      if (!valid.length) return;
      const latestMs = valid[valid.length - 1].t;
      const ageHours = (nowMs - latestMs) / 36e5;
      oldestObservationHours = Math.max(oldestObservationHours, ageHours);

      // The issue hour is always "now" so the curve really covers the next
      // 48 hours. When the newest observation is older than
      // STALE_AFTER_HOURS the gap is filled by repeating the most recent
      // 24-hour pattern (a labelled persistence nowcast) and every row is
      // flagged `is_stale`, which the UI surfaces to the user.
      const issueMs = Math.floor(nowMs / 36e5) * 36e5;
      const gapHours = Math.round((issueMs - latestMs) / 36e5);
      const stale = gapHours > STALE_AFTER_HOURS;
      if (stale) staleAreas++;

      const observed = hist.filter((h) => h.t <= latestMs);
      const trimmed = observed.slice(-96);
      for (let k = 1; k <= gapHours && trimmed.length >= 24; k++) {
        const src = trimmed[trimmed.length - 24 + ((k - 1) % 24)];
        trimmed.push({ ...src, t: latestMs + k * 36e5 });
      }
      if (!trimmed.length) return;
      if (trimmed[trimmed.length - 1].t !== issueMs) {
        trimmed.push({ ...valid[valid.length - 1], t: issueMs });
      }

      const dateKey = new Date(issueMs).toISOString().slice(0, 10);
      const cal = calByKey.get(`${area.city_id}|${dateKey}`);
      const national = calByKey.get(`*|${dateKey}`);
      const calendar = {
        event_weight: (cal?.weight ?? 0) + (national?.weight ?? 0),
        is_festival: Math.max(cal?.festival ?? 0, national?.festival ?? 0),
      };

      const base = baseFeatures(
        trimmed,
        {
          road_density: Number(area.road_density),
          traffic_index: Number(area.traffic_index),
          industrial_distance: Number(area.industrial_distance),
          industrial_share: Number(area.industrial_share),
          green_cover: Number(area.green_cover),
          log_population: Number(area.log_population),
        },
        calendar,
        cityMean.get(area.city_id as string) ?? NaN,
      );

      const targets = Array.from({ length: 48 }, (_, i) => issueMs + (i + 1) * 36e5);
      const matrix = forecastMatrix(base, weatherByCity.get(area.city_id as string) ?? [], targets, featureSpec);
      const curve = forecastCurve(matrix, area.city_id as string);

      const issued = new Date(issueMs);
      issues.push({ area: areaId, issued });
      curve.forEach((c, i) => {
        // A NaN prediction (e.g. an area with no recent history) is skipped
        // rather than written as a broken forecast row.
        if (!Number.isFinite(c.aqi)) return;
        rows.push([
          areaId, issued, new Date(targets[i]), c.horizon, c.aqi, c.lower, c.upper,
          c.pm25, c.category, c.modelVersion, stale,
        ]);
      });
    });

    // ---------------------------------------------------------------- step 4
    await sql.begin(async (tx) => {
      for (const i of issues) {
        await tx`DELETE FROM forecasts WHERE area_id = ${i.area} AND issued_at = ${i.issued}`;
      }
      await tx`INSERT INTO forecasts ${tx(toObjects(rows, [
        "area_id", "issued_at", "target_time", "horizon_hours",
        "predicted_aqi", "lower_bound", "upper_bound", "predicted_pm25",
        "category", "model_version", "is_stale",
      ]) as never)}`;

      // carry the offline SHAP explanations forward by horizon
      await tx`
        INSERT INTO forecast_explanations (forecast_id, rank, driver_name, plain_english_reason, impact_value)
        SELECT f.forecast_id, e.rank, e.driver_name, e.plain_english_reason, e.impact_value
        FROM forecasts f
        JOIN forecasts p
          ON p.area_id = f.area_id AND p.horizon_hours = f.horizon_hours AND p.issued_at < f.issued_at
        JOIN forecast_explanations e ON e.forecast_id = p.forecast_id
        WHERE f.issued_at = (SELECT max(issued_at) FROM forecasts WHERE area_id = f.area_id)
          AND p.issued_at = (SELECT max(issued_at) FROM forecasts WHERE area_id = f.area_id AND issued_at < f.issued_at)
          AND NOT EXISTS (SELECT 1 FROM forecast_explanations x WHERE x.forecast_id = f.forecast_id)
        ON CONFLICT DO NOTHING`;

      // keep only the three newest issues per area (lean history)
      await tx`
        DELETE FROM forecasts f USING (
          SELECT area_id, issued_at, row_number() OVER (PARTITION BY area_id ORDER BY issued_at DESC) AS rn
          FROM (SELECT DISTINCT area_id, issued_at FROM forecasts) d
        ) old
        WHERE f.area_id = old.area_id AND f.issued_at = old.issued_at AND old.rn > 3`;

      // Drop partial issues (fewer than 40 hourly rows) left behind by an
      // interrupted run so the UI never shows a truncated curve.
      await tx`
        DELETE FROM forecasts f USING (
          SELECT area_id, issued_at FROM forecasts
          GROUP BY area_id, issued_at HAVING count(*) < 40
        ) bad
        WHERE f.area_id = bad.area_id AND f.issued_at = bad.issued_at`;
    });

    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    const note = [
      `${issues.length} areas`,
      `${rows.length} forecast rows`,
      `${nowcastRows} nowcast rows`,
      `latest observation ${oldestObservationHours.toFixed(1)} h old`,
      staleAreas ? `${staleAreas} areas stale (history shifted)` : "fresh",
      nowcastError ? `nowcast failed: ${nowcastError}` : null,
      `${seconds}s`,
    ].filter(Boolean).join("; ");

    await sql`UPDATE job_runs SET status = 'success', finished_at = now(), rows_updated = ${rows.length},
              error_note = ${note.slice(0, 1000)}
              WHERE run_id = ${run.run_id}`;

    return Response.json({
      ok: true,
      areas: issues.length,
      rows: rows.length,
      nowcastRows,
      staleAreas,
      latestObservationHours: Number(oldestObservationHours.toFixed(1)),
      nowcastError,
      seconds: Number(seconds),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await sql`UPDATE job_runs SET status = 'failed', finished_at = now(), error_note = ${message.slice(0, 1000)}
              WHERE run_id = ${run.run_id}`;
    return Response.json(
      { ok: false, error: message, ...(process.env.NODE_ENV === "production" ? {} : { stack: error instanceof Error ? error.stack : null }) },
      { status: 500 },
    );
  }
}
