import type { AqiCategory, ForecastPoint } from "./types";

/** Single red scale - pale = clean, deep red = severe. */
export const CATEGORY_STYLE: Record<AqiCategory, { bg: string; fg: string; line: string }> = {
  Good: { bg: "#F2F2F2", fg: "#0D0D0D", line: "#D8D8D8" },
  Satisfactory: { bg: "#FFC9C4", fg: "#200606", line: "#FFB3AD" },
  Moderate: { bg: "#FF837A", fg: "#200606", line: "#FF837A" },
  Poor: { bg: "#FF4D40", fg: "#FFFFFF", line: "#FF4D40" },
  "Very Poor": { bg: "#C00500", fg: "#FFFFFF", line: "#C00500" },
  Severe: { bg: "#780200", fg: "#FFFFFF", line: "#780200" },
  "No data": { bg: "#262626", fg: "#8A8A8A", line: "#333333" },
};

export function categoryFor(aqi: number | null | undefined): AqiCategory {
  if (aqi === null || aqi === undefined || Number.isNaN(aqi)) return "No data";
  if (aqi <= 50) return "Good";
  if (aqi <= 100) return "Satisfactory";
  if (aqi <= 200) return "Moderate";
  if (aqi <= 300) return "Poor";
  if (aqi <= 400) return "Very Poor";
  return "Severe";
}

export function categoryStyle(aqi: number | null | undefined) {
  return CATEGORY_STYLE[categoryFor(aqi)];
}

export const CATEGORY_ORDER: AqiCategory[] = [
  "Good", "Satisfactory", "Moderate", "Poor", "Very Poor", "Severe",
];

/** One-line advice shown under the big number. */
export function oneLineAdvice(aqi: number | null): string {
  switch (categoryFor(aqi)) {
    case "Good":
      return "Air is clean today. A good time to be outside.";
    case "Satisfactory":
      return "Acceptable air. Sensitive groups should take it easy on long outdoor efforts.";
    case "Moderate":
      return "Unhealthy for sensitive groups. Limit long or intense outdoor activity.";
    case "Poor":
      return "Everyone may feel effects. Keep outdoor time short and windows closed.";
    case "Very Poor":
      return "Health alert. Avoid outdoor activity and wear an N95 if you must go out.";
    case "Severe":
      return "Emergency conditions. Stay indoors, seal gaps and run a purifier if you have one.";
    default:
      return "Live data is temporarily unavailable for this area.";
  }
}

export const ACTIVITIES = [
  { id: "run", label: "Run", emoji: "🏃", window: [5, 10], window2: [17, 20] },
  { id: "commute", label: "Commute", emoji: "🚗", window: [8, 10], window2: [18, 20] },
  { id: "walk", label: "School walk", emoji: "🎒", window: [7, 9], window2: [15, 17] },
  { id: "cycle", label: "Cycle", emoji: "🚲", window: [6, 10], window2: [16, 19] },
] as const;

export type ActivityId = (typeof ACTIVITIES)[number]["id"];

export interface Window {
  start: string;
  end: string;
  avgAqi: number;
  category: AqiCategory;
  score: number;
}

/**
 * Cleanest 2-hour window in the next 48 h. Outside the activity's natural
 * hours a penalty is added, so a 3 a.m. minimum is not suggested for a run.
 */
export function bestWindow(
  points: ForecastPoint[],
  activity: ActivityId = "run",
  tz = "Asia/Kolkata",
): Window | null {
  if (!points.length) return null;
  const act = ACTIVITIES.find((a) => a.id === activity)!;
  const hourOf = (iso: string) =>
    Number(
      new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: tz }).format(
        new Date(iso),
      ),
    );

  const candidates: Window[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const hour = hourOf(a.target_time);
    const inWindow =
      (hour >= act.window[0] && hour < act.window[1]) ||
      (hour >= act.window2[0] && hour < act.window2[1]);
    const avg = (a.predicted_aqi + b.predicted_aqi) / 2;
    const score = avg + (inWindow ? 0 : 25);
    candidates.push({
      start: a.target_time,
      end: b.target_time,
      avgAqi: Math.round(avg),
      category: categoryFor(avg),
      score,
    });
  }
  candidates.sort((x, y) => x.score - y.score || x.avgAqi - y.avgAqi);
  return candidates[0] ?? null;
}

export function relativeHours(iso: string | null): string {
  if (!iso) return "unknown";
  const diff = (Date.now() - new Date(iso).getTime()) / 36e5;
  if (diff < 0.75) return "just now";
  if (diff < 24) return `${Math.round(diff)} hour${Math.round(diff) === 1 ? "" : "s"} ago`;
  const d = Math.round(diff / 24);
  return `${d} day${d === 1 ? "" : "s"} ago`;
}

export function formatIST(iso: string, tz = "Asia/Kolkata", opts?: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: tz,
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    ...opts,
  }).format(new Date(iso));
}

export function hourLabel(iso: string, tz = "Asia/Kolkata") {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: tz, hour: "numeric", hour12: true,
  }).format(new Date(iso));
}

// ---------------------------------------------------------------------------
// CPCB AQI computation (TypeScript mirror of ml/common.py compute_aqi)
//
// Used by the daily cron job to turn the fresh Open-Meteo pollutant feed into
// AQI rows before forecasting. CPCB uses 24-hour means for PM2.5/PM10/NO2/SO2
// and 8-hour means for CO/O3, and requires at least three pollutants.
// ---------------------------------------------------------------------------

type Pollutant = "pm25" | "pm10" | "no2" | "so2" | "co" | "o3";

const BREAKPOINTS: Record<Pollutant, [number, number, number, number][]> = {
  pm25: [[0, 30, 0, 50], [30, 60, 51, 100], [60, 90, 101, 200], [90, 120, 201, 300], [120, 250, 301, 400], [250, 500, 401, 500]],
  pm10: [[0, 50, 0, 50], [50, 100, 51, 100], [100, 250, 101, 200], [250, 350, 201, 300], [350, 430, 301, 400], [430, 600, 401, 500]],
  no2: [[0, 40, 0, 50], [40, 80, 51, 100], [80, 180, 101, 200], [180, 280, 201, 300], [280, 400, 301, 400], [400, 800, 401, 500]],
  so2: [[0, 40, 0, 50], [40, 80, 51, 100], [80, 380, 101, 200], [380, 800, 201, 300], [800, 1600, 301, 400], [1600, 2000, 401, 500]],
  co: [[0, 1, 0, 50], [1, 2, 51, 100], [2, 10, 101, 200], [10, 17, 201, 300], [17, 34, 301, 400], [34, 50, 401, 500]],
  o3: [[0, 50, 0, 50], [50, 100, 51, 100], [100, 168, 101, 200], [168, 208, 201, 300], [208, 748, 301, 400], [748, 1000, 401, 500]],
};

export function subIndex(pollutant: Pollutant, value: number): number {
  if (!Number.isFinite(value)) return NaN;
  const bp = BREAKPOINTS[pollutant];
  for (const [cLo, cHi, iLo, iHi] of bp) {
    if (value >= cLo && value <= cHi) {
      return Math.min(500, Math.max(0, ((iHi - iLo) / (cHi - cLo)) * (value - cLo) + iLo));
    }
  }
  return value > bp[bp.length - 1][1] ? 500 : NaN;
}

export interface PollutantRow {
  pm25: number | null;
  pm10: number | null;
  no2: number | null;
  so2: number | null;
  co: number | null;   // mg/m3 (CPCB unit)
  o3: number | null;
}

/**
 * Compute AQI for the LAST row of a chronological series of pollutant rows
 * (one hour per row, no gaps). Rolling means use min_periods 6 (24 h) and 4
 * (8 h), matching the offline pipeline so that live and historical AQI agree.
 */
export function computeAqi(series: PollutantRow[]): { aqi: number; dominant: Pollutant | null } {
  if (!series.length) return { aqi: NaN, dominant: null };
  const n = series.length;
  const mean = (get: (r: PollutantRow) => number | null, size: number, minCount: number) => {
    const vals: number[] = [];
    for (let i = Math.max(0, n - size); i < n; i++) {
      const v = get(series[i]);
      if (v !== null && Number.isFinite(v)) vals.push(v);
    }
    return vals.length >= minCount ? vals.reduce((a, b) => a + b, 0) / vals.length : NaN;
  };
  const subs: [Pollutant, number][] = [
    ["pm25", subIndex("pm25", mean((r) => r.pm25, 24, 6))],
    ["pm10", subIndex("pm10", mean((r) => r.pm10, 24, 6))],
    ["no2", subIndex("no2", mean((r) => r.no2, 24, 6))],
    ["so2", subIndex("so2", mean((r) => r.so2, 24, 6))],
    ["co", subIndex("co", mean((r) => r.co, 8, 4))],
    ["o3", subIndex("o3", mean((r) => r.o3, 8, 4))],
  ];
  const valid = subs.filter(([, v]) => Number.isFinite(v));
  if (valid.length < 3) return { aqi: NaN, dominant: null };
  valid.sort((a, b) => b[1] - a[1]);
  return { aqi: Math.round(valid[0][1]), dominant: valid[0][0] };
}
