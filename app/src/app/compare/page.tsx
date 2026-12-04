import Link from "next/link";
import type { Metadata } from "next";
import { getAllAreas, getForecast, resolveCity } from "@/lib/queries";
import { CompareControls } from "@/components/CompareControls";
import { AqiBadge, EmptyState } from "@/components/ui";
import { categoryFor, categoryStyle, formatIST, hourLabel } from "@/lib/aqi";
import type { ForecastPoint } from "@/lib/types";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Compare" };

function DualLine({ a, b }: { a: ForecastPoint[]; b: ForecastPoint[] }) {
  const W = 760, H = 260, PAD = { t: 20, r: 14, b: 28, l: 40 };
  const max = Math.max(150, ...a.map((p) => p.upper_bound), ...b.map((p) => p.upper_bound));
  const yMax = Math.ceil((max * 1.1) / 50) * 50;
  const x = (i: number) => PAD.l + (i / 47) * (W - PAD.l - PAD.r);
  const y = (v: number) => PAD.t + (1 - v / yMax) * (H - PAD.t - PAD.b);
  const path = (pts: ForecastPoint[]) =>
    pts.slice(0, 48).map((p, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(p.predicted_aqi)}`).join(" ");
  const ticks = [0, 100, 200, 300, 400, 500].filter((v) => v <= yMax);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Comparison chart">
      {ticks.map((v) => (
        <g key={v}>
          <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke="rgba(255,255,255,0.06)" strokeDasharray="3 5" />
          <text x={PAD.l - 8} y={y(v) + 4} textAnchor="end" fontSize="10" fill="rgba(255,255,255,0.35)">{v}</text>
        </g>
      ))}
      {a.filter((_, i) => i % 12 === 0).map((p, idx) => (
        <text key={p.target_time} x={x(idx * 12)} y={H - 8} textAnchor="middle" fontSize="10" fill="rgba(255,255,255,0.35)">
          {hourLabel(p.target_time)}
        </text>
      ))}
      <path d={path(a)} fill="none" stroke="#E10600" strokeWidth="2.5" strokeLinejoin="round" />
      <path d={path(b)} fill="none" stroke="#FFFFFF" strokeWidth="2" strokeDasharray="5 4" strokeLinejoin="round" />
    </svg>
  );
}

export default async function ComparePage({
  searchParams,
}: {
  searchParams: Promise<{ city?: string; a?: string; b?: string }>;
}) {
  const sp = await searchParams;
  const cityId = await resolveCity(sp.city);
  const areas = await getAllAreas();
  if (!areas.length) return <EmptyState title="No areas" body="Run the ingestion pipeline first." />;

  const left = areas.find((x) => String(x.area_id) === sp.a) ?? areas.find((x) => x.city_id === cityId) ?? areas[0];
  const right = areas.find((x) => String(x.area_id) === sp.b) ?? areas.find((x) => x.area_id !== left.area_id) ?? areas[0];

  const [lb, rb] = await Promise.all([getForecast(left.area_id), getForecast(right.area_id)]);
  const lp = lb?.points ?? [];
  const rp = rb?.points ?? [];
  const avg = (pts: ForecastPoint[]) => (pts.length ? Math.round(pts.slice(0, 24).reduce((s, p) => s + p.predicted_aqi, 0) / Math.min(24, pts.length)) : null);
  const peak = (pts: ForecastPoint[]) => (pts.length ? Math.max(...pts.slice(0, 48).map((p) => p.predicted_aqi)) : null);

  return (
    <div className="space-y-6">
      <div>
        <p className="label">Compare</p>
        <h1 className="h1 mt-1">Two neighbourhoods, side by side</h1>
        <p className="mt-2 max-w-2xl text-sm text-white/50">
          Compare any two areas, in the same city or across India. Solid red is the left area, dashed white is the right.
        </p>
      </div>

      <CompareControls areas={areas} a={left.area_id} b={right.area_id} />

      <div className="card card-pad">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="h-2.5 w-2.5 rounded-full bg-red-500" />
            <div>
              <p className="font-medium">{left.name}</p>
              <p className="text-xs text-white/40">{left.city_name}</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className="h-2.5 w-2.5 rounded-full bg-white" />
            <div>
              <p className="font-medium">{right.name}</p>
              <p className="text-xs text-white/40">{right.city_name}</p>
            </div>
          </div>
        </div>
        <DualLine a={lp} b={rp} />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {[
          { area: left, bundle: lb, pts: lp },
          { area: right, bundle: rb, pts: rp },
        ].map(({ area, bundle, pts }) => (
          <div key={area.area_id} className="card card-pad">
            <div className="flex items-start justify-between">
              <div>
                <p className="label">{area.city_name}</p>
                <p className="mt-1 font-display text-xl font-semibold">{area.name}</p>
              </div>
              <AqiBadge aqi={area.aqi} />
            </div>
            <div className="mt-4 flex items-end gap-3">
              <span className="font-display text-5xl font-semibold tabular-nums" style={{ color: categoryStyle(area.aqi).bg }}>
                {area.aqi ?? "–"}
              </span>
              <span className="mb-2 text-xs text-white/40">{categoryFor(area.aqi)} now</span>
            </div>
            <dl className="mt-5 grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="label">24 h average</dt>
                <dd className="mt-1 tabular-nums">{avg(pts) ?? "–"}</dd>
              </div>
              <div>
                <dt className="label">48 h peak</dt>
                <dd className="mt-1 tabular-nums">{peak(pts) ?? "–"}</dd>
              </div>
              <div>
                <dt className="label">PM2.5</dt>
                <dd className="mt-1 tabular-nums">{area.pm25 ? `${area.pm25} µg/m³` : "–"}</dd>
              </div>
              <div>
                <dt className="label">Issued</dt>
                <dd className="mt-1 text-xs">{bundle?.issuedAt ? formatIST(bundle.issuedAt) : "–"}</dd>
              </div>
            </dl>
            <Link href={`/forecast?city=${area.city_id}&area=${area.area_id}`} className="mt-5 inline-block text-xs text-white/45 hover:text-white">
              Full forecast →
            </Link>
          </div>
        ))}
      </div>
    </div>
  );
}
