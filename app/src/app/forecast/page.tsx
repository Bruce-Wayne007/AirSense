import Link from "next/link";
import type { Metadata } from "next";
import { getAreas, getCity, getForecast, getForecastMeta, getModelMetrics, resolveCity } from "@/lib/queries";
import { categoryFor, categoryStyle, oneLineAdvice, relativeHours } from "@/lib/aqi";
import { AreaSelect } from "@/components/AreaSelect";
import { ForecastExplorer } from "@/components/ForecastExplorer";
import { AqiBadge, EmptyState, Freshness } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "City forecast" };

export default async function ForecastPage({
  searchParams,
}: {
  searchParams: Promise<{ city?: string; area?: string }>;
}) {
  const sp = await searchParams;
  const cityId = await resolveCity(sp.city);
  const [city, areas, meta, metrics] = await Promise.all([
    getCity(cityId), getAreas(cityId), getForecastMeta(cityId), getModelMetrics(),
  ]);
  const area = areas.find((a) => String(a.area_id) === sp.area) ?? areas[0];
  if (!city || !area) return <EmptyState title="City not available" body="Pick another city from the header." />;

  const bundle = await getForecast(area.area_id);
  const cityMetrics = metrics.filter((m) => m.city_id === cityId);
  const current = area.aqi;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="label">
            <Link href={`/?city=${cityId}`} className="hover:text-white/70">{city.name}</Link> / neighbourhood
          </p>
          <h1 className="h1 mt-1">{area.name}</h1>
          <p className="mt-2 max-w-2xl text-sm text-white/50">{oneLineAdvice(current)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <AreaSelect cityId={cityId} areas={areas} current={area.area_id} />
          <Freshness issuedAt={bundle?.issuedAt ?? meta.issuedAt} stale={bundle?.stale} observedAt={bundle?.observedAt} />
        </div>
      </div>

      <div className="card card-pad flex flex-wrap items-center gap-6">
        <div className="flex items-end gap-3">
          <span className="font-display text-6xl font-semibold tabular-nums" style={{ color: categoryStyle(current).bg }}>
            {current ?? "–"}
          </span>
          <div className="mb-1.5">
            <AqiBadge aqi={current} />
            <p className="mt-1 text-[11px] text-white/35">
              {area.timestamp ? `now · observed ${relativeHours(area.timestamp)}` : "no observation"}
            </p>
          </div>
        </div>
        <div className="h-12 w-px bg-white/10" />
        <div className="grid flex-1 grid-cols-2 gap-x-8 gap-y-2 text-sm sm:grid-cols-4">
          <div>
            <p className="label">PM2.5</p>
            <p className="mt-1 tabular-nums">{area.pm25 ? `${Math.round(area.pm25)} µg/m³` : "–"}</p>
          </div>
          <div>
            <p className="label">PM10</p>
            <p className="mt-1 tabular-nums">{area.pm10 ? `${Math.round(area.pm10)} µg/m³` : "–"}</p>
          </div>
          <div>
            <p className="label">Road density</p>
            <p className="mt-1 tabular-nums">{area.road_density ? `${area.road_density} km/km²` : "–"}</p>
          </div>
          <div>
            <p className="label">Green cover</p>
            <p className="mt-1 tabular-nums">{area.green_cover_pct !== null ? `${Math.round(area.green_cover_pct)}%` : "–"}</p>
          </div>
        </div>
      </div>

      <ForecastExplorer points={bundle?.points ?? []} explanations={bundle?.explanations ?? {}} />

      <div className="grid gap-4 md:grid-cols-3">
        {[6, 24, 48].map((h) => {
          const m = cityMetrics.find((x) => x.horizon_hours === h);
          return (
            <div key={h} className="card card-pad">
              <p className="label">Model accuracy · {h} h ahead</p>
              {m ? (
                <>
                  <p className="mt-2 font-display text-2xl font-semibold">
                    MAE <span className="text-red-500">{m.mae}</span>
                  </p>
                  <p className="mt-1 text-xs text-white/45">
                    vs persistence {m.baseline_mae ?? "–"} · category accuracy {Math.round(m.category_accuracy * 100)}%
                  </p>
                </>
              ) : (
                <p className="mt-2 text-sm text-white/45">Not evaluated yet.</p>
              )}
            </div>
          );
        })}
      </div>

      <p className="text-xs text-white/35">
        Values are CPCB AQI computed from CAMS modelled concentrations for this neighbourhood grid point - not a
        regulatory monitor reading. Category: {categoryFor(current)}.{" "}
        <Link href={`/about?city=${cityId}`} className="link-underline">How this works</Link>
      </p>
    </div>
  );
}
