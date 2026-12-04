import Link from "next/link";
import type { Metadata } from "next";
import { getAreas, getCity, getCityForecastGrid, getForecastMeta, resolveCity } from "@/lib/queries";
import { CityMap } from "@/components/maps/CityMap";
import { categoryFor, categoryStyle } from "@/lib/aqi";
import { AreaSelect } from "@/components/AreaSelect";
import { EmptyState, Freshness } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Neighbourhood map" };

export default async function MapPage({
  searchParams,
}: {
  searchParams: Promise<{ city?: string; area?: string }>;
}) {
  const sp = await searchParams;
  const cityId = await resolveCity(sp.city);
  const [city, areas, grid, meta] = await Promise.all([
    getCity(cityId), getAreas(cityId), getCityForecastGrid(cityId), getForecastMeta(cityId),
  ]);
  if (!city) return <EmptyState title="City not available" body="Pick another city." />;

  const selected = areas.find((a) => String(a.area_id) === sp.area);
  const hottest = [...grid.areas].sort((a, b) => (b.current ?? 0) - (a.current ?? 0))[0];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="label">City map</p>
          <h1 className="h1 mt-1">{city.name} neighbourhood heat</h1>
          <p className="mt-2 max-w-2xl text-sm text-white/50">
            Each circle is a neighbourhood. Drag the slider to watch the next 48 hours. Hover for the
            range and the category.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <AreaSelect cityId={cityId} areas={areas} current={selected?.area_id} placeholder="Highlight area" />
          <Freshness issuedAt={meta.issuedAt} stale={meta.stale} observedAt={meta.observedAt} />
        </div>
      </div>

      <CityMap areas={grid.areas} center={[city.latitude, city.longitude]} selected={selected?.area_id} />

      <div className="grid gap-3 sm:grid-cols-3">
        {areas.slice(0, 9).map((a) => (
          <Link
            key={a.area_id}
            href={`/map?city=${cityId}&area=${a.area_id}`}
            className={`card flex items-center justify-between p-3 text-sm ${selected?.area_id === a.area_id ? "border-red-500/40" : ""}`}
          >
            <span className="truncate">{a.name}</span>
            <span className="flex items-center gap-2">
              <span className="font-semibold tabular-nums" style={{ color: categoryStyle(a.aqi).bg }}>{a.aqi ?? "–"}</span>
              <span className="text-[10px] text-white/35">{categoryFor(a.aqi)}</span>
            </span>
          </Link>
        ))}
      </div>

      {hottest && (
        <p className="text-xs text-white/35">
          Hottest neighbourhood right now: <span className="text-white/70">{hottest.name}</span> at{" "}
          {hottest.current ?? "–"} AQI. Heat circles are interpolated around a 9-point grid, not sensor
          readings.
        </p>
      )}
    </div>
  );
}
