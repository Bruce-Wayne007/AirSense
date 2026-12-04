import Link from "next/link";
import type { Metadata } from "next";
import geoJson from "@/data/india-states.json";
import { IndiaMap } from "@/components/maps/IndiaMap";
import { getCities, resolveCity } from "@/lib/queries";
import { categoryFor, categoryStyle } from "@/lib/aqi";
import { AqiBadge, EmptyState, SectionTitle } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "India overview" };

export default async function IndiaPage({
  searchParams,
}: {
  searchParams: Promise<{ city?: string }>;
}) {
  const sp = await searchParams;
  const cityId = await resolveCity(sp.city);
  const cities = await getCities();
  const ranked = [...cities].sort((a, b) => (b.current_aqi ?? -1) - (a.current_aqi ?? -1));
  const withData = ranked.filter((c) => c.current_aqi !== null);
  const national = withData.length
    ? Math.round(withData.reduce((s, c) => s + (c.current_aqi ?? 0), 0) / withData.length)
    : null;
  const worst = withData[0];
  const best = withData[withData.length - 1];

  if (!cities.length) return <EmptyState title="No data yet" body="Run the ingestion pipeline to populate cities." />;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="label">India overview</p>
          <h1 className="h1 mt-1">Where the air is worst right now</h1>
          <p className="mt-2 max-w-2xl text-sm text-white/50">
            Latest modelled AQI across {cities.length} cities and{" "}
            {cities.reduce((s, c) => s + c.areas, 0)} neighbourhoods. Marker size and shade follow severity.
          </p>
        </div>
        <div className="flex gap-2">
          <div className="card px-4 py-3">
            <p className="label">National mean</p>
            <p className="mt-1 text-xl font-semibold tabular-nums">{national ?? "–"}</p>
          </div>
          <div className="card px-4 py-3">
            <p className="label">Cleanest</p>
            <p className="mt-1 text-xl font-semibold">{best?.name ?? "–"}</p>
          </div>
        </div>
      </div>

      <div className="card overflow-hidden">
        <IndiaMap cities={cities} geo={geoJson as unknown as GeoJSON.FeatureCollection} selected={cityId} />
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] px-5 py-4">
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-white/45">
            {(["Good", "Satisfactory", "Moderate", "Poor", "Very Poor", "Severe"] as const).map((c) => (
              <span key={c} className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: categoryStyle(c === "Good" ? 20 : c === "Satisfactory" ? 80 : c === "Moderate" ? 150 : c === "Poor" ? 250 : c === "Very Poor" ? 350 : 450).bg }} />
                {c}
              </span>
            ))}
          </div>
          <p className="text-[11px] text-white/30">Modelled estimates (CAMS), not monitor readings.</p>
        </div>
      </div>

      <section>
        <SectionTitle title="City leaderboard" subtitle="Ranked by current city-average AQI." />
        <div className="card overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-white/[0.06] text-left text-[11px] uppercase tracking-wider text-white/35">
                <th className="px-5 py-3 font-medium">#</th>
                <th className="px-3 py-3 font-medium">City</th>
                <th className="px-3 py-3 font-medium">State</th>
                <th className="px-3 py-3 text-right font-medium">AQI</th>
                <th className="px-3 py-3 font-medium">Category</th>
                <th className="hidden px-3 py-3 text-right font-medium sm:table-cell">Areas</th>
                <th className="hidden px-3 py-3 text-right font-medium md:table-cell">Data quality</th>
                <th className="px-5 py-3" />
              </tr>
            </thead>
            <tbody>
              {ranked.map((c, i) => (
                <tr key={c.city_id} className={`border-b border-white/[0.04] last:border-0 ${c.city_id === cityId ? "bg-red-500/[0.05]" : ""}`}>
                  <td className="px-5 py-3 tabular-nums text-white/35">{i + 1}</td>
                  <td className="px-3 py-3 font-medium">{c.name}</td>
                  <td className="px-3 py-3 text-white/45">{c.state}</td>
                  <td className="px-3 py-3 text-right font-display text-lg font-semibold tabular-nums" style={{ color: categoryStyle(c.current_aqi).bg }}>
                    {c.current_aqi ?? "–"}
                  </td>
                  <td className="px-3 py-3"><AqiBadge aqi={c.current_aqi} /></td>
                  <td className="hidden px-3 py-3 text-right tabular-nums text-white/45 sm:table-cell">{c.areas}</td>
                  <td className="hidden px-3 py-3 text-right tabular-nums text-white/45 md:table-cell">{c.data_quality_score ?? "–"}%</td>
                  <td className="px-5 py-3 text-right">
                    <Link href={`/forecast?city=${c.city_id}`} className="text-xs text-white/45 hover:text-white">Forecast →</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {worst && (
          <p className="mt-3 text-xs text-white/35">
            Worst right now: <span className="text-white/70">{worst.name}</span> at {worst.current_aqi} AQI ({categoryFor(worst.current_aqi)}).
          </p>
        )}
      </section>
    </div>
  );
}
