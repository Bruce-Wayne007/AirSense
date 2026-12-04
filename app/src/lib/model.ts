/**
 * Tiny LightGBM tree interpreter (exported by ml/export_model.py).
 *
 * The cron refresh uses this to recompute forecasts from the newest
 * observations and weather forecast without shipping Python or LightGBM to
 * Vercel. Models are ~1-3 MB each, well inside the 250 MB function limit.
 */
import metricsJson from "@/data/metrics.json";
import aqi1 from "./models/aqi_h1.json";
import aqi6 from "./models/aqi_h6.json";
import aqi12 from "./models/aqi_h12.json";
import aqi24 from "./models/aqi_h24.json";
import aqi36 from "./models/aqi_h36.json";
import aqi48 from "./models/aqi_h48.json";
import pm1 from "./models/pm25_h1.json";
import pm6 from "./models/pm25_h6.json";
import pm12 from "./models/pm25_h12.json";
import pm24 from "./models/pm25_h24.json";
import pm36 from "./models/pm25_h36.json";
import pm48 from "./models/pm25_h48.json";

export interface Tree {
  f: number[];
  t: number[];
  l: number[];
  r: number[];
  v: number[];
  dl: number[];
}

export interface Model {
  knot: number;
  features: string[];
  trees: Tree[];
}

export interface FeatureSpec {
  features: string[];
}

const AQI_MODELS: Record<number, Model> = {
  1: aqi1 as Model, 6: aqi6 as Model, 12: aqi12 as Model,
  24: aqi24 as Model, 36: aqi36 as Model, 48: aqi48 as Model,
};
const PM_MODELS: Record<number, Model> = {
  1: pm1 as Model, 6: pm6 as Model, 12: pm12 as Model,
  24: pm24 as Model, 36: pm36 as Model, 48: pm48 as Model,
};

export const KNOTS = [1, 6, 12, 24, 36, 48];

export function spec(): FeatureSpec {
  return { features: (aqi1 as Model).features };
}

export function predictTree(model: Model, x: number[]): number {
  let total = 0;
  for (const tree of model.trees) {
    let i = 0;
    // Trees are acyclic and every path ends in a leaf; the guard is defensive.
    for (let guard = 0; guard < 4096; guard++) {
      const f = tree.f[i];
      if (f < 0) {
        total += tree.v[i];
        break;
      }
      const value = x[f];
      const goLeft = Number.isNaN(value) ? tree.dl[i] === 1 : value <= tree.t[i];
      i = goLeft ? tree.l[i] : tree.r[i];
    }
  }
  return total;
}

export function predictKnot(knot: number, rows: number[][], kind: "aqi" | "pm25" = "aqi"): number[] {
  const model = kind === "aqi" ? AQI_MODELS[knot] : PM_MODELS[knot];
  if (!model) throw new Error(`No ${kind} model for ${knot} h`);
  return rows.map((row) => predictTree(model, row));
}

/** Linear interpolation in log-horizon space between trained knots. */
export function interpolateAt(values: Record<number, number>, h: number): number {
  if (h <= KNOTS[0]) return values[KNOTS[0]];
  if (h >= KNOTS[KNOTS.length - 1]) return values[KNOTS[KNOTS.length - 1]];
  let lo = KNOTS[0];
  let hi = KNOTS[KNOTS.length - 1];
  for (const k of KNOTS) {
    if (k <= h) lo = k;
    if (k >= h) {
      hi = k;
      break;
    }
  }
  if (lo === hi) return values[lo];
  const w = (Math.log(h) - Math.log(lo)) / (Math.log(hi) - Math.log(lo));
  return (1 - w) * values[lo] + w * values[hi];
}

interface Conformal {
  conformal?: Record<string, Record<string, [number, number]>>;
}

export function intervalOffsets(h: number, city: string): [number, number] {
  const conf = (metricsJson as unknown as Conformal).conformal ?? {};
  const at = (k: number): [number, number] => {
    const block = conf[String(k)] ?? {};
    return (block[city] ?? block.global ?? [-30, 30]) as [number, number];
  };
  let lo = KNOTS[0];
  let hi = KNOTS[KNOTS.length - 1];
  for (const k of KNOTS) {
    if (k <= h) lo = k;
    if (k >= h) {
      hi = k;
      break;
    }
  }
  if (lo === hi) return at(lo);
  const w = (h - lo) / (hi - lo);
  const a = at(lo);
  const b = at(hi);
  return [a[0] * (1 - w) + b[0] * w, a[1] * (1 - w) + b[1] * w];
}

export function aqiCategory(aqi: number): string {
  if (aqi <= 50) return "Good";
  if (aqi <= 100) return "Satisfactory";
  if (aqi <= 200) return "Moderate";
  if (aqi <= 300) return "Poor";
  if (aqi <= 400) return "Very Poor";
  return "Severe";
}

export function nearestKnot(h: number): number {
  return KNOTS.reduce((a, b) => (Math.abs(b - h) < Math.abs(a - h) ? b : a));
}

/** Full 48-hour curve from a matrix of 48 feature rows. */
export function forecastCurve(rows: number[][], city: string) {
  const aqiByKnot: Record<number, number[]> = {};
  const pmByKnot: Record<number, number[]> = {};
  for (const k of KNOTS) {
    aqiByKnot[k] = predictKnot(k, rows, "aqi");
    pmByKnot[k] = predictKnot(k, rows, "pm25");
  }
  return rows.map((_, i) => {
    const h = i + 1;
    const aqi = interpolateAt(Object.fromEntries(KNOTS.map((k) => [k, aqiByKnot[k][i]])), h);
    const pm = interpolateAt(Object.fromEntries(KNOTS.map((k) => [k, pmByKnot[k][i]])), h);
    const [loOff, hiOff] = intervalOffsets(h, city);
    const pred = Math.max(0, Math.min(500, aqi));
    const lower = Math.max(0, pred + loOff);
    const upper = Math.min(500, Math.max(pred + hiOff, lower + 5));
    return {
      horizon: h,
      aqi: Math.round(pred * 10) / 10,
      lower: Math.round(lower * 10) / 10,
      upper: Math.round(upper * 10) / 10,
      pm25: Math.max(0, Math.round(pm * 10) / 10),
      category: aqiCategory(pred),
      modelVersion: `global-lgbm-h${nearestKnot(h)}`,
    };
  });
}
