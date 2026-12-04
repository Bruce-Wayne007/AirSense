"use client";

import { useMemo, useState } from "react";
import { ForecastChart } from "./ForecastChart";
import { AqiBadge } from "./ui";
import { bestWindow, categoryFor, categoryStyle, formatIST } from "@/lib/aqi";
import type { Explanation, ForecastPoint } from "@/lib/types";

const TZ = "Asia/Kolkata";

export function ForecastExplorer({
  points,
  explanations,
}: {
  points: ForecastPoint[];
  explanations: Record<string, Explanation[]>;
}) {
  const initial = points.findIndex((p) => p.horizon_hours === 12);
  const [selected, setSelected] = useState(initial >= 0 ? initial : 0);

  const point = points[selected];
  const reasons = useMemo(() => {
    if (!point) return [];
    if (explanations[point.target_time]?.length) return explanations[point.target_time];
    // fall back to the nearest explained hour
    const keys = Object.keys(explanations).sort();
    if (!keys.length) return [];
    let bestKey = keys[0];
    let bestD = Infinity;
    for (const k of keys) {
      const d = Math.abs(new Date(k).getTime() - new Date(point.target_time).getTime());
      if (d < bestD) {
        bestD = d;
        bestKey = k;
      }
    }
    return explanations[bestKey];
  }, [point, explanations]);

  const next24 = points.slice(0, 24);
  const peak = next24.length ? next24.reduce((a, b) => (a.predicted_aqi > b.predicted_aqi ? a : b)) : null;
  const clean = bestWindow(points, "run");
  const avg24 = next24.length ? Math.round(next24.reduce((s, p) => s + p.predicted_aqi, 0) / next24.length) : null;

  if (!points.length) {
    return (
      <div className="card card-pad text-sm text-white/50">
        No forecast has been published for this area yet. Run the refresh job (see README) to generate one.
      </div>
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1.55fr_1fr]">
      <div className="card card-pad">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="label">48-hour forecast</p>
            <p className="mt-1 text-sm text-white/45">Hover the line, click a point to see what drives it.</p>
          </div>
          <div className="flex gap-4 text-right text-xs text-white/45">
            <div>
              <p className="text-[10px] uppercase tracking-wider">24 h avg</p>
              <p className="text-base font-semibold text-white">{avg24}</p>
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider">24 h peak</p>
              <p className="text-base font-semibold" style={{ color: categoryStyle(peak?.predicted_aqi).bg }}>
                {peak?.predicted_aqi ?? "–"}
              </p>
            </div>
          </div>
        </div>

        <ForecastChart points={points} selected={selected} onSelect={setSelected} tz={TZ} />

        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {points
            .filter((p) => [6, 24, 48].includes(p.horizon_hours))
            .map((p) => (
              <button
                key={p.horizon_hours}
                onClick={() => setSelected(points.indexOf(p))}
                className={`rounded-xl border p-3 text-left transition-colors ${
                  point?.horizon_hours === p.horizon_hours ? "border-red-500/40 bg-red-500/[0.06]" : "border-white/[0.06] hover:border-white/15"
                }`}
              >
                <p className="label">+{p.horizon_hours} h</p>
                <p className="mt-1 flex items-baseline gap-2">
                  <span className="font-display text-2xl font-semibold tabular-nums">{p.predicted_aqi}</span>
                  <AqiBadge aqi={p.predicted_aqi} />
                </p>
                <p className="mt-1 text-[11px] text-white/35">
                  range {p.lower_bound}–{p.upper_bound}
                </p>
              </button>
            ))}
        </div>
      </div>

      <div className="card card-pad flex flex-col">
        <div className="flex items-start justify-between">
          <div>
            <p className="label">Why this number?</p>
            <p className="mt-1 text-sm text-white/50">
              {point ? formatIST(point.target_time, TZ) : "–"}
            </p>
          </div>
          {point && <AqiBadge aqi={point.predicted_aqi} />}
        </div>

        <div className="mt-5 flex items-end gap-3">
          <span className="font-display text-5xl font-semibold tabular-nums" style={{ color: categoryStyle(point?.predicted_aqi).bg }}>
            {point?.predicted_aqi}
          </span>
          <span className="mb-2 text-sm text-white/45">
            {categoryFor(point?.predicted_aqi)}
            {point?.predicted_pm25 ? ` · PM2.5 ${point.predicted_pm25}` : ""}
          </span>
        </div>

        <ol className="mt-6 space-y-4">
          {reasons.length ? (
            reasons.map((r) => (
              <li key={r.rank} className="flex gap-3">
                <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-red-500/15 text-[11px] font-semibold text-red-400">
                  {r.rank}
                </span>
                <div>
                  <p className="text-sm font-medium capitalize">{r.driver_name.replace(/_/g, " ")}</p>
                  <p className="mt-0.5 text-sm leading-relaxed text-white/55">{r.plain_english_reason}</p>
                </div>
              </li>
            ))
          ) : (
            <li className="text-sm text-white/45">Explanations are not available for this hour.</li>
          )}
        </ol>

        <p className="mt-auto pt-6 text-[11px] leading-relaxed text-white/30">
          Reasons are SHAP values computed offline for this exact forecast. They explain the model, not the
          real atmosphere, and are not medical advice.
        </p>
      </div>
    </div>
  );
}
