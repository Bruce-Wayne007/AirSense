import Link from "next/link";
import type { Metadata } from "next";
import { Fragment } from "react";
import metrics from "@/data/metrics.json";
import { getCoverage, getLastJobRun, getModelMetrics, resolveCity } from "@/lib/queries";
import { EmptyState, Freshness, SectionTitle } from "@/components/ui";
import { relativeHours } from "@/lib/aqi";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "About and how it works" };

type Metrics = {
  generated_at?: string | null;
  horizons?: Record<string, {
    global_lgbm?: { mae: number; rmse: number; category_accuracy: number; n: number };
    baseline_persistence?: { mae: number };
    per_city_lgbm?: Record<string, { mae: number }>;
    per_city_combined?: { mae: number };
    per_city_wins?: string;
    ridge?: { mae: number };
    random_forest?: { mae: number };
    confusion_matrix?: { labels: string[]; matrix: number[][] };
    by_season?: Record<string, { mae: number }>;
  }>;
  leave_one_city_out?: Record<string, Record<string, { mae: number; baseline_mae: number }>>;
  cold_start?: { city: string; horizon: number; curve: { days: number; mae: number }[] } | null;
};

const M = metrics as Metrics;

const SOURCES = [
  { name: "Open-Meteo Air Quality", detail: "CAMS global reanalysis and forecast: PM2.5, PM10, NO2, SO2, CO, O3 at 0.4° grid.", label: "Modelled" },
  { name: "Open-Meteo Historical Weather", detail: "ERA5 reanalysis and IFS forecast: temperature, humidity, wind, rain, pressure, cloud.", label: "Modelled" },
  { name: "CPCB AQI method", detail: "Sub-indices and 24 h / 8 h averaging as defined by India's Central Pollution Control Board.", label: "Standard" },
  { name: "OpenStreetMap", detail: "Major road density, industrial land use and green cover within ~5.5 km of each area centroid.", label: "Measured (map data)" },
  { name: "WorldPop 2020", detail: "1 km population density per neighbourhood.", label: "Estimated (modelled census)" },
  { name: "NASA FIRMS", detail: "VIIRS active fires within 200 km. Optional: requires a free FIRMS_MAP_KEY.", label: "Optional" },
];

export default async function AboutPage({
  searchParams,
}: {
  searchParams: Promise<{ city?: string }>;
}) {
  const sp = await searchParams;
  const cityId = await resolveCity(sp.city);
  const [coverage, metricsRows, lastRun] = await Promise.all([
    getCoverage(), getModelMetrics(), getLastJobRun("refresh"),
  ]);
  if (!coverage.length) return <EmptyState title="No data yet" body="Run the ingestion pipeline first." />;

  const h24 = M.horizons?.["24"];
  const loo = M.leave_one_city_out?.["24"] ?? {};
  const cold = M.cold_start;
  const cm = h24?.confusion_matrix;

  return (
    <div className="space-y-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="label">About</p>
          <h1 className="h1 mt-1">How AirSense works</h1>
          <p className="mt-2 max-w-2xl text-sm text-white/50">
            A forecasting system built to be honest about what it measures, what it estimates and where it
            fails.
          </p>
        </div>
        <div className="flex flex-col items-end gap-2">
          <Freshness issuedAt={lastRun?.finished_at ?? null} />
          {lastRun && (
            <span className="text-[11px] text-white/35">
              refresh job · {relativeHours(lastRun.finished_at)}
            </span>
          )}
        </div>
      </div>

      {/* pipeline */}
      <section className="card card-pad">
        <SectionTitle title="The pipeline" subtitle="Heavy work runs offline; Vercel only reads precomputed results." />
        <ol className="grid gap-3 md:grid-cols-5">
          {[
            ["1 · Ingest", "12 months of hourly air quality and weather per neighbourhood, OSM land use, calendar."],
            ["2 · Train", "LightGBM per horizon (1, 6, 12, 24, 36, 48 h), compared with persistence, Ridge and Random Forest."],
            ["3 · Explain", "SHAP values turned into plain-English reasons for the top three drivers."],
            ["4 · Publish", "Forecasts, intervals and explanations written to Neon Postgres."],
            ["5 · Serve", "Next.js on Vercel reads rows in milliseconds; a daily cron refreshes the nowcast."],
          ].map(([t, d]) => (
            <li key={t} className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-red-400">{t}</p>
              <p className="mt-2 text-[13px] leading-relaxed text-white/60">{d}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* coverage */}
      <section>
        <SectionTitle title="Data coverage" subtitle="Per-city completeness of the 12-month hourly record." />
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-white/[0.06] text-left text-[11px] uppercase tracking-wider text-white/35">
                <th className="px-5 py-3 font-medium">City</th>
                <th className="px-3 py-3 text-right font-medium">Areas</th>
                <th className="px-3 py-3 text-right font-medium">Hourly rows</th>
                <th className="px-3 py-3 font-medium">Period</th>
                <th className="px-3 py-3 text-right font-medium">Valid AQI</th>
                <th className="px-3 py-3 font-medium">Source</th>
                <th className="px-5 py-3 text-right font-medium">Quality</th>
              </tr>
            </thead>
            <tbody>
              {coverage.map((c) => (
                <tr key={c.city_id} className={`border-b border-white/[0.04] last:border-0 ${c.city_id === cityId ? "bg-red-500/[0.04]" : ""}`}>
                  <td className="px-5 py-3 font-medium">{c.name}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{c.areas}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{c.readings.toLocaleString()}</td>
                  <td className="px-3 py-3 text-xs text-white/45">
                    {c.first_ts?.slice(0, 10)} → {c.last_ts?.slice(0, 10)}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">{c.completeness ?? "–"}%</td>
                  <td className="px-3 py-3 text-xs text-white/45">{c.source}</td>
                  <td className="px-5 py-3 text-right">
                    <span className={`chip ${c.status === "active" ? "text-emerald-300/80" : "text-amber-300/80"}`}>
                      {c.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 max-w-3xl text-xs leading-relaxed text-white/40">
          <strong className="text-white/70">Measured vs estimated.</strong> No public, free, key-less station
          feed covers all eight cities for twelve months, so the air quality layer is the CAMS model grid
          interpolated to each neighbourhood centroid. Every reading is therefore flagged{" "}
          <em>is_estimated = true</em> and labelled &quot;modelled estimate&quot; in the interface. Weather is
          ERA5/IFS reanalysis. Road density, industry and green cover are real OpenStreetMap measurements;
          population is WorldPop&apos;s modelled 1 km surface. We never present modelled or estimated values as
          regulatory monitor readings.
        </p>
      </section>

      {/* accuracy */}
      <section>
        <SectionTitle title="Model accuracy" subtitle="Held-out test window: 16 Oct - 30 Nov 2026, never used in training." />
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[680px] text-sm">
            <thead>
              <tr className="border-b border-white/[0.06] text-left text-[11px] uppercase tracking-wider text-white/35">
                <th className="px-5 py-3 font-medium">City</th>
                {[6, 24, 48].map((h) => (
                  <th key={h} className="px-3 py-3 text-right font-medium" colSpan={3}>
                    {h} h ahead
                  </th>
                ))}
              </tr>
              <tr className="border-b border-white/[0.06] text-left text-[10px] uppercase tracking-wider text-white/25">
                <th className="px-5 py-2" />
                {[6, 24, 48].map((h) => (
                  <Fragment key={h}>
                    <th className="px-3 py-2 text-right">MAE</th>
                    <th className="px-3 py-2 text-right">baseline</th>
                    <th className="px-3 py-2 text-right">cat. acc</th>
                  </Fragment>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...new Set(metricsRows.map((m) => m.city_id))].map((cid) => (
                <tr key={cid} className="border-b border-white/[0.04] last:border-0">
                  <td className="px-5 py-2.5 font-medium capitalize">{cid}</td>
                  {[6, 24, 48].map((h) => {
                    const m = metricsRows.find((x) => x.city_id === cid && x.horizon_hours === h);
                    return (
                      <Fragment key={h}>
                        <td className="px-3 py-2.5 text-right tabular-nums text-red-400">{m?.mae ?? "–"}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-white/35">{m?.baseline_mae ?? "–"}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{m ? `${Math.round(m.category_accuracy * 100)}%` : "–"}</td>
                      </Fragment>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-4 grid gap-4 md:grid-cols-3">
          {[6, 24, 48].map((h) => {
            const r = M.horizons?.[String(h)];
            if (!r) return null;
            return (
              <div key={h} className="card card-pad">
                <p className="label">{h} h model comparison</p>
                <div className="mt-3 space-y-1.5 text-sm">
                  <Row k="Persistence" v={r.baseline_persistence?.mae} />
                  <Row k="Ridge" v={r.ridge?.mae} />
                  <Row k="Random forest" v={r.random_forest?.mae} />
                  <Row k="Global LightGBM" v={r.global_lgbm?.mae} accent />
                  <Row k="Per-city LightGBM" v={r.per_city_combined?.mae} />
                </div>
                <p className="mt-3 text-[11px] text-white/35">
                  Per-city models beat the global model in {r.per_city_wins ?? "–"}.
                </p>
              </div>
            );
          })}
        </div>
      </section>

      {/* generalisation */}
      <section className="grid gap-4 lg:grid-cols-2">
        <div className="card card-pad">
          <SectionTitle title="Unseen city test" subtitle="Leave-one-city-out, 24 h horizon: train on 7 cities, test on the 8th." />
          <div className="space-y-2">
            {Object.entries(loo).length ? (
              Object.entries(loo).map(([city, m]) => (
                <div key={city} className="flex items-center justify-between text-sm">
                  <span className="capitalize text-white/65">{city}</span>
                  <span className="tabular-nums">
                    MAE {m.mae} <span className="text-white/30">(baseline {m.baseline_mae})</span>
                  </span>
                </div>
              ))
            ) : (
              <p className="text-sm text-white/45">Run <code className="text-white/70">ml/train.py --stage loo</code> to populate this test.</p>
            )}
          </div>
        </div>

        <div className="card card-pad">
          <SectionTitle title="Cold start" subtitle={cold ? `Days of data needed for ${cold.city} (${cold.horizon} h ahead).` : "Learning curve for a new city."} />
          {cold?.curve?.length ? (
            <div className="flex h-32 items-end gap-3">
              {cold.curve.map((c) => {
                const max = Math.max(...cold.curve.map((x) => x.mae));
                return (
                  <div key={c.days} className="flex flex-1 flex-col items-center gap-1">
                    <span className="text-[10px] tabular-nums text-white/50">{c.mae}</span>
                    <div className="w-full rounded-t bg-red-500/80" style={{ height: `${(c.mae / max) * 90}%` }} />
                    <span className="text-[10px] text-white/35">{c.days}d</span>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-sm text-white/45">Run <code className="text-white/70">ml/train.py --stage coldstart</code> to populate this curve.</p>
          )}
        </div>
      </section>

      {/* confusion */}
      {cm && (
        <section className="card card-pad">
          <SectionTitle title="Category confusion matrix" subtitle="24 h horizon, held-out window. Rows are observed, columns predicted." />
          <div className="overflow-x-auto">
            <table className="text-xs">
              <thead>
                <tr>
                  <th />
                  {cm.labels.map((l) => <th key={l} className="px-2 py-1 text-white/40">{l.slice(0, 4)}</th>)}
                </tr>
              </thead>
              <tbody>
                {cm.matrix.map((row, i) => {
                  const total = row.reduce((a, b) => a + b, 0) || 1;
                  return (
                    <tr key={cm.labels[i]}>
                      <td className="pr-2 text-right text-white/50">{cm.labels[i]}</td>
                      {row.map((v, j) => (
                        <td key={j} className="p-0.5">
                          <div
                            className="grid h-8 w-12 place-items-center rounded text-[10px] tabular-nums"
                            style={{
                              background: i === j ? `rgba(225,6,0,${0.15 + (v / total) * 0.75})` : `rgba(255,255,255,${(v / total) * 0.12})`,
                            }}
                          >
                            {v}
                          </div>
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* sources */}
      <section>
        <SectionTitle title="Data sources" />
        <div className="grid gap-3 md:grid-cols-2">
          {SOURCES.map((s) => (
            <div key={s.name} className="card p-4">
              <div className="flex items-center justify-between">
                <p className="font-medium">{s.name}</p>
                <span className="chip text-[10px]">{s.label}</span>
              </div>
              <p className="mt-1.5 text-[13px] leading-relaxed text-white/50">{s.detail}</p>
            </div>
          ))}
        </div>
      </section>

      {/* limitations */}
      <section className="card card-pad">
        <SectionTitle title="Limitations, stated plainly" />
        <ul className="grid gap-3 text-[13px] leading-relaxed text-white/55 md:grid-cols-2">
          {[
            "Air quality is modelled (CAMS), not measured by CPCB monitors. Street-level differences inside a 0.4° grid cell are interpolated, not observed.",
            "Nine neighbourhoods per city is a sample, not full coverage. Areas without a grid point use the nearest one.",
            "Boundary-layer height was unavailable on the free tier; wind speed and temperature act as proxies.",
            "NASA FIRMS fire features need a free API key; without one, fire counts are zero and that signal is lost.",
            "Festival dates are the notified dates and can shift by a day; exam-season flags are approximate.",
            "Forecast intervals are calibrated on a two-month validation window, so unusual winters may fall outside them.",
            "Resident reports are sparse and self-selected; they are a sanity check, not a training label.",
          ].map((t) => (
            <li key={t} className="flex gap-2">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-red-500/70" />
              {t}
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-2xl border border-red-500/20 bg-red-500/[0.04] p-6">
        <p className="font-display text-lg font-semibold">Health disclaimer</p>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-white/60">
          AirSense is informational and not medical advice. It does not diagnose or treat any condition.
          People with asthma, COPD, heart disease, pregnant women and young children should follow their
          clinician&apos;s advice. If you or someone near you has trouble breathing, chest pain or dizziness
          during a pollution episode, seek medical help immediately.
        </p>
        <p className="mt-4 text-xs text-white/35">
          Last model run: {M.generated_at ? new Date(M.generated_at).toLocaleString("en-IN") : "not recorded"} ·{" "}
          <Link href={`/report?city=${cityId}`} className="link-underline">Report what you see</Link>
        </p>
      </section>
    </div>
  );
}

function Row({ k, v, accent = false }: { k: string; v?: number; accent?: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-white/50">{k}</span>
      <span className={`tabular-nums ${accent ? "font-semibold text-red-400" : ""}`}>{v ?? "–"}</span>
    </div>
  );
}
