import { cache } from "react";
import { db } from "./db";
import type {
  AdviceProfile, Area, City, CoverageRow, Explanation, ForecastBundle,
  ForecastPoint,
} from "./types";
import { categoryFor } from "./aqi";

export const DEFAULT_CITY = "delhi";

export const getCities = cache(async (): Promise<City[]> => {
  const rows = await db()`
    SELECT c.city_id, c.name, c.state, c.latitude, c.longitude,
           c.data_quality_score, c.status,
           count(DISTINCT a.area_id)::int AS areas,
           avg(l.aqi) AS current_aqi,
           max(l.timestamp) AS latest_at
    FROM cities c
    LEFT JOIN areas a ON a.city_id = c.city_id
    LEFT JOIN latest_readings l ON l.area_id = a.area_id
    GROUP BY c.city_id
    ORDER BY c.name`;
  return rows.map((r) => ({
    ...r,
    data_quality_score: r.data_quality_score === null ? null : Number(r.data_quality_score),
    current_aqi: r.current_aqi === null ? null : Math.round(Number(r.current_aqi)),
    latest_at: r.latest_at ? new Date(r.latest_at).toISOString() : null,
  })) as City[];
});

export const getCity = cache(async (cityId: string): Promise<City | null> => {
  const cities = await getCities();
  return cities.find((c) => c.city_id === cityId) ?? null;
});

export async function resolveCity(raw?: string | null): Promise<string> {
  const cities = await getCities();
  if (raw && cities.some((c) => c.city_id === raw)) return raw;
  return cities[0]?.city_id ?? DEFAULT_CITY;
}

export const getAreas = cache(async (cityId: string): Promise<Area[]> => {
  const rows = await db()`
    SELECT a.area_id, a.name, a.latitude, a.longitude,
           l.aqi, l.pm25, l.pm10, l.timestamp, coalesce(l.is_estimated, true) AS is_estimated,
           f.road_density, f.green_cover_pct, f.industrial_distance_km
    FROM areas a
    LEFT JOIN latest_readings l ON l.area_id = a.area_id
    LEFT JOIN area_features f ON f.area_id = a.area_id
    WHERE a.city_id = ${cityId}
    ORDER BY a.name`;
  return rows.map((r) => ({
    ...r,
    aqi: r.aqi === null ? null : Math.round(Number(r.aqi)),
    timestamp: r.timestamp ? new Date(r.timestamp).toISOString() : null,
  })) as Area[];
});

export const getForecast = cache(async (areaId: number): Promise<ForecastBundle | null> => {
  const sql = db();
  const [area] = await sql`
    SELECT a.area_id, a.name, a.latitude, a.longitude, a.city_id,
           l.aqi, l.pm25, l.pm10, l.timestamp, coalesce(l.is_estimated, true) AS is_estimated,
           f.road_density, f.green_cover_pct, f.industrial_distance_km
    FROM areas a
    LEFT JOIN latest_readings l ON l.area_id = a.area_id
    LEFT JOIN area_features f ON f.area_id = a.area_id
    WHERE a.area_id = ${areaId}`;
  if (!area) return null;

  const points = await sql`
    WITH issue AS (SELECT max(issued_at) AS m FROM forecasts WHERE area_id = ${areaId})
    SELECT f.forecast_id, f.issued_at, f.target_time, f.horizon_hours, f.predicted_aqi,
           f.lower_bound, f.upper_bound, f.predicted_pm25, f.category, f.model_version,
           f.is_stale
    FROM forecasts f, issue
    WHERE f.area_id = ${areaId} AND f.issued_at = issue.m
    ORDER BY f.target_time`;

  const expl = await sql`
    SELECT e.forecast_id, e.rank, e.driver_name, e.plain_english_reason, e.impact_value,
           f.target_time
    FROM forecast_explanations e
    JOIN forecasts f USING (forecast_id)
    WHERE f.area_id = ${areaId}
      AND f.issued_at = (SELECT max(issued_at) FROM forecasts WHERE area_id = ${areaId})
    ORDER BY e.rank`;

  const explanations: Record<string, Explanation[]> = {};
  for (const e of expl) {
    const key = new Date(e.target_time).toISOString();
    (explanations[key] ||= []).push({
      rank: Number(e.rank),
      driver_name: e.driver_name,
      plain_english_reason: e.plain_english_reason,
      impact_value: Number(e.impact_value),
    });
  }

  return {
    area: {
      ...(area as unknown as Area),
      aqi: area.aqi === null ? null : Math.round(Number(area.aqi)),
      timestamp: area.timestamp ? new Date(area.timestamp).toISOString() : null,
    },
    issuedAt: points[0] ? new Date(points[0].issued_at).toISOString() : null,
    // A forecast is stale when the cron job had to shift old observations
    // forward because no fresher data reached the database.
    stale: points.some((p) => p.is_stale === true),
    observedAt: area.timestamp ? new Date(area.timestamp).toISOString() : null,
    points: points.map((p) => ({
      forecast_id: Number(p.forecast_id),
      target_time: new Date(p.target_time).toISOString(),
      horizon_hours: Number(p.horizon_hours),
      predicted_aqi: Math.round(Number(p.predicted_aqi)),
      lower_bound: Math.round(Number(p.lower_bound)),
      upper_bound: Math.round(Number(p.upper_bound)),
      predicted_pm25: p.predicted_pm25 === null ? null : Math.round(Number(p.predicted_pm25)),
      category: p.category,
      model_version: p.model_version,
    })) as ForecastPoint[],
    explanations,
  };
});

/** Forecast for the whole city: mean of all areas, hour by hour. */
export async function getCityForecast(cityId: string) {
  const rows = await db()`
    WITH issue AS (
      SELECT a.city_id, max(f.issued_at) AS m
      FROM forecasts f JOIN areas a USING (area_id)
      WHERE a.city_id = ${cityId}
      GROUP BY a.city_id
    )
    SELECT f.target_time, f.horizon_hours,
           avg(f.predicted_aqi) AS predicted_aqi,
           avg(f.lower_bound) AS lower_bound,
           avg(f.upper_bound) AS upper_bound,
           min(f.predicted_aqi) AS min_aqi,
           max(f.predicted_aqi) AS max_aqi
    FROM forecasts f
    JOIN areas a USING (area_id)
    JOIN issue ON issue.city_id = a.city_id AND issue.m = f.issued_at
    WHERE a.city_id = ${cityId}
    GROUP BY f.target_time, f.horizon_hours
    ORDER BY f.target_time`;
  return rows.map((r) => ({
    target_time: new Date(r.target_time).toISOString(),
    horizon_hours: Number(r.horizon_hours),
    predicted_aqi: Math.round(Number(r.predicted_aqi)),
    lower_bound: Math.round(Number(r.lower_bound)),
    upper_bound: Math.round(Number(r.upper_bound)),
    min_aqi: Math.round(Number(r.min_aqi)),
    max_aqi: Math.round(Number(r.max_aqi)),
    category: categoryFor(Number(r.predicted_aqi)),
  }));
}

export async function getForecastMeta(cityId?: string) {
  const sql = db();
  const [row] = cityId
    ? await sql`
        SELECT max(f.issued_at) AS issued_at, count(DISTINCT f.area_id)::int AS areas,
               bool_or(f.is_stale) AS stale
        FROM forecasts f JOIN areas a USING (area_id)
        WHERE a.city_id = ${cityId}`
    : await sql`SELECT max(issued_at) AS issued_at, count(DISTINCT area_id)::int AS areas,
                       bool_or(is_stale) AS stale FROM forecasts`;
  const [obs] = cityId
    ? await sql`SELECT max(l.timestamp) AS t FROM latest_readings l
                JOIN areas a USING (area_id) WHERE a.city_id = ${cityId}`
    : await sql`SELECT max(timestamp) AS t FROM latest_readings`;
  return {
    issuedAt: row?.issued_at ? new Date(row.issued_at).toISOString() : null,
    areas: Number(row?.areas ?? 0),
    stale: row?.stale === true,
    observedAt: obs?.t ? new Date(obs.t).toISOString() : null,
  };
}

/** Every area's 48-hour forecast for the map time slider. */
export async function getCityForecastGrid(cityId: string) {
  const rows = await db()`
    WITH issue AS (
      SELECT a.area_id, max(f.issued_at) AS m
      FROM forecasts f JOIN areas a USING (area_id)
      WHERE a.city_id = ${cityId}
      GROUP BY a.area_id
    )
    SELECT a.area_id, a.name, a.latitude, a.longitude,
           f.target_time, f.horizon_hours, f.predicted_aqi, f.lower_bound, f.upper_bound,
           l.aqi AS current_aqi
    FROM forecasts f
    JOIN areas a USING (area_id)
    JOIN issue ON issue.area_id = a.area_id AND issue.m = f.issued_at
    LEFT JOIN latest_readings l ON l.area_id = a.area_id
    WHERE a.city_id = ${cityId}
    ORDER BY a.area_id, f.target_time`;

  const areas = new Map<number, {
    area_id: number; name: string; lat: number; lon: number; current: number | null;
    times: string[]; values: number[]; lower: number[]; upper: number[];
  }>();
  for (const r of rows) {
    let a = areas.get(Number(r.area_id));
    if (!a) {
      a = {
        area_id: Number(r.area_id), name: r.name, lat: Number(r.latitude), lon: Number(r.longitude),
        current: r.current_aqi === null ? null : Math.round(Number(r.current_aqi)),
        times: [], values: [], lower: [], upper: [],
      };
      areas.set(a.area_id, a);
    }
    a.times.push(new Date(r.target_time).toISOString());
    a.values.push(Math.round(Number(r.predicted_aqi)));
    a.lower.push(Math.round(Number(r.lower_bound)));
    a.upper.push(Math.round(Number(r.upper_bound)));
  }
  return { areas: [...areas.values()], issuedAt: null as string | null };
}

export async function getLastJobRun(job = "refresh") {
  const [row] = await db()`
    SELECT run_id, job_name, started_at, finished_at, status, rows_updated, error_note
    FROM job_runs WHERE job_name = ${job}
    ORDER BY started_at DESC LIMIT 1`;
  return row
    ? {
        ...row,
        started_at: new Date(row.started_at).toISOString(),
        finished_at: row.finished_at ? new Date(row.finished_at).toISOString() : null,
      }
    : null;
}

/** All areas across all cities, for the compare pickers. */
export const getAllAreas = cache(async () => {
  const rows = await db()`
    SELECT a.area_id, a.name, a.city_id, c.name AS city_name,
           l.aqi, l.pm25, l.pm10, l.timestamp, coalesce(l.is_estimated, true) AS is_estimated,
           a.latitude, a.longitude
    FROM areas a
    JOIN cities c USING (city_id)
    LEFT JOIN latest_readings l USING (area_id)
    ORDER BY c.name, a.name`;
  return rows.map((r) => ({
    area_id: Number(r.area_id),
    name: r.name as string,
    city_id: r.city_id as string,
    city_name: r.city_name as string,
    aqi: r.aqi === null ? null : Math.round(Number(r.aqi)),
    pm25: r.pm25 === null ? null : Math.round(Number(r.pm25)),
    timestamp: r.timestamp ? new Date(r.timestamp).toISOString() : null,
  }));
});

export async function getProfiles(): Promise<AdviceProfile[]> {
  const rows = await db()`
    SELECT profile_id, name, description, icon, advice_text, sort_order
    FROM advice_profiles ORDER BY sort_order`;
  return rows as unknown as AdviceProfile[];
}

export async function getHistory(areaId: number, days = 30) {
  const rows = await db()`
    SELECT date_trunc('day', timestamp)::date AS day,
           avg(aqi) AS aqi, avg(pm25) AS pm25, max(aqi) AS max_aqi
    FROM air_readings
    WHERE area_id = ${areaId} AND timestamp > now() - (${days} || ' days')::interval
    GROUP BY 1 ORDER BY 1`;
  return rows.map((r) => ({
    day: String(r.day).slice(0, 10),
    aqi: Math.round(Number(r.aqi)),
    pm25: Math.round(Number(r.pm25)),
    max_aqi: Math.round(Number(r.max_aqi)),
  }));
}

export async function getCoverage(): Promise<CoverageRow[]> {
  const rows = await db()`
    SELECT c.city_id, c.name, c.status, c.data_quality_score,
           count(DISTINCT a.area_id)::int AS areas,
           count(r.reading_id)::int AS readings,
           count(r.aqi)::int AS aqi_readings,
           min(r.timestamp) AS first_ts, max(r.timestamp) AS last_ts,
           count(DISTINCT s.station_id)::int AS stations,
           min(s.source) AS source
    FROM cities c
    LEFT JOIN areas a ON a.city_id = c.city_id
    LEFT JOIN air_readings r ON r.area_id = a.area_id
    LEFT JOIN stations s ON s.area_id = a.area_id
    GROUP BY c.city_id ORDER BY c.name`;
  return rows.map((r) => {
    const expected = 8760 * Math.max(Number(r.areas), 1);
    return {
      city_id: r.city_id,
      name: r.name,
      areas: Number(r.areas),
      readings: Number(r.readings),
      aqi_readings: Number(r.aqi_readings),
      first_ts: r.first_ts ? new Date(r.first_ts).toISOString() : null,
      last_ts: r.last_ts ? new Date(r.last_ts).toISOString() : null,
      completeness: r.readings ? Math.round((Number(r.aqi_readings) / expected) * 1000) / 10 : null,
      data_quality_score: r.data_quality_score === null ? null : Number(r.data_quality_score),
      status: r.status,
      source: r.source ?? "open-meteo-cams",
    } as CoverageRow;
  });
}

export async function getModelMetrics() {
  const rows = await db()`
    SELECT city_id, model_version, horizon_hours, mae, rmse, category_accuracy, baseline_mae, n_rows
    FROM city_metrics
    WHERE model_version LIKE 'global-%'
    ORDER BY city_id, horizon_hours`;
  return rows.map((r) => ({
    city_id: r.city_id,
    horizon_hours: Number(r.horizon_hours),
    mae: Number(r.mae),
    rmse: Number(r.rmse),
    category_accuracy: Number(r.category_accuracy),
    baseline_mae: r.baseline_mae === null ? null : Number(r.baseline_mae),
    n_rows: Number(r.n_rows),
  }));
}

/** Aggregates for the Insights page - all computed in one round trip. */
export async function getInsights(cityId: string) {
  const sql = db();
  const byHour = await sql`
    SELECT extract(hour FROM timestamp)::int AS hour, avg(aqi) AS aqi, count(*)::int AS n
    FROM air_readings r JOIN areas a USING (area_id)
    WHERE a.city_id = ${cityId} AND aqi IS NOT NULL
    GROUP BY 1 ORDER BY 1`;

  const byMonth = await sql`
    SELECT extract(month FROM timestamp)::int AS month, avg(aqi) AS aqi,
           percentile_cont(0.9) WITHIN GROUP (ORDER BY aqi) AS p90
    FROM air_readings r JOIN areas a USING (area_id)
    WHERE a.city_id = ${cityId} AND aqi IS NOT NULL
    GROUP BY 1 ORDER BY 1`;

  const byDow = await sql`
    SELECT extract(isodow FROM timestamp)::int AS dow,
           extract(hour FROM timestamp)::int AS hour,
           avg(aqi) AS aqi
    FROM air_readings r JOIN areas a USING (area_id)
    WHERE a.city_id = ${cityId} AND aqi IS NOT NULL
    GROUP BY 1,2`;

  const festival = await sql`
    SELECT (ce.event_id IS NOT NULL) AS festival,
           avg(r.aqi) AS aqi, count(*)::int AS n
    FROM air_readings r
    JOIN areas a USING (area_id)
    LEFT JOIN calendar_events ce
      ON ce.date = r.timestamp::date
     AND ce.type = 'festival'
     AND (ce.city_id = a.city_id OR ce.city_id IS NULL)
    WHERE a.city_id = ${cityId} AND r.aqi IS NOT NULL
    GROUP BY 1`;

  const wind = await sql`
    SELECT CASE
             WHEN w.wind_speed < 4 THEN '0-4 km/h'
             WHEN w.wind_speed < 8 THEN '4-8 km/h'
             WHEN w.wind_speed < 12 THEN '8-12 km/h'
             ELSE '12+ km/h' END AS bucket,
           avg(r.aqi) AS aqi, count(*)::int AS n,
           min(w.wind_speed) AS lo
    FROM air_readings r
    JOIN areas a USING (area_id)
    JOIN weather w ON w.area_id = r.area_id AND w.timestamp = r.timestamp
    WHERE a.city_id = ${cityId} AND r.aqi IS NOT NULL AND w.wind_speed IS NOT NULL
    GROUP BY 1 ORDER BY lo`;

  const worst = await sql`
    SELECT a.name, avg(r.aqi) AS aqi
    FROM air_readings r JOIN areas a USING (area_id)
    WHERE a.city_id = ${cityId} AND r.timestamp > now() - interval '90 days' AND r.aqi IS NOT NULL
    GROUP BY a.name ORDER BY avg(r.aqi) DESC LIMIT 5`;

  return {
    byHour: byHour.map((r) => ({ hour: Number(r.hour), aqi: Math.round(Number(r.aqi)), n: Number(r.n) })),
    byMonth: byMonth.map((r) => ({
      month: Number(r.month),
      aqi: Math.round(Number(r.aqi)),
      p90: Math.round(Number(r.p90)),
    })),
    byDow: byDow.map((r) => ({ dow: Number(r.dow), hour: Number(r.hour), aqi: Math.round(Number(r.aqi)) })),
    festival: festival.map((r) => ({
      festival: Boolean(r.festival),
      aqi: Math.round(Number(r.aqi)),
      n: Number(r.n),
    })),
    wind: wind.map((r) => ({ bucket: r.bucket as string, aqi: Math.round(Number(r.aqi)), n: Number(r.n) })),
    worst: worst.map((r) => ({ name: r.name as string, aqi: Math.round(Number(r.aqi)) })),
  };
}

export async function getAreaRankings(cityId: string, limit = 10) {
  const rows = await db()`
    SELECT a.area_id, a.name, l.aqi, l.pm25
    FROM areas a JOIN latest_readings l USING (area_id)
    WHERE a.city_id = ${cityId} AND l.aqi IS NOT NULL
    ORDER BY l.aqi DESC LIMIT ${limit}`;
  return rows.map((r) => ({
    area_id: Number(r.area_id),
    name: r.name as string,
    aqi: Math.round(Number(r.aqi)),
    pm25: Math.round(Number(r.pm25 ?? 0)),
  }));
}

export async function getReportStats(cityId: string) {
  const [row] = await db()`
    SELECT count(*)::int AS total,
           count(*) FILTER (WHERE timestamp > now() - interval '24 hours')::int AS today,
           avg(smell_visibility_rating) AS avg_rating
    FROM user_reports WHERE city_id = ${cityId}`;
  return {
    total: Number(row?.total ?? 0),
    today: Number(row?.today ?? 0),
    avgRating: row?.avg_rating === null ? null : Number(Number(row.avg_rating).toFixed(1)),
  };
}
