import type { Metadata } from "next";
import { getAreas, getCity, getForecast, getForecastMeta, getProfiles, resolveCity } from "@/lib/queries";
import { AdviceExplorer } from "@/components/AdviceExplorer";
import { AreaSelect } from "@/components/AreaSelect";
import { EmptyState, Freshness } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Health advice" };

export default async function AdvicePage({
  searchParams,
}: {
  searchParams: Promise<{ city?: string; area?: string }>;
}) {
  const sp = await searchParams;
  const cityId = await resolveCity(sp.city);
  const [city, areas, profiles, meta] = await Promise.all([
    getCity(cityId), getAreas(cityId), getProfiles(), getForecastMeta(cityId),
  ]);
  const area = areas.find((a) => String(a.area_id) === sp.area) ?? areas[0];
  if (!city || !area) return <EmptyState title="City not available" body="Pick another city." />;

  const bundle = await getForecast(area.area_id);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="label">Health advice · {city.name}</p>
          <h1 className="h1 mt-1">What should you do today?</h1>
          <p className="mt-2 max-w-2xl text-sm text-white/50">
            Pick who you are. Advice follows the CPCB AQI category at {area.name} and the cleanest hours in the
            next 48 hours.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <AreaSelect cityId={cityId} areas={areas} current={area.area_id} />
          <Freshness issuedAt={bundle?.issuedAt ?? meta.issuedAt} stale={bundle?.stale} observedAt={bundle?.observedAt} />
        </div>
      </div>

      <AdviceExplorer
        profiles={profiles}
        points={bundle?.points ?? []}
        currentAqi={area.aqi ?? city.current_aqi}
      />

      <div className="card card-pad text-xs leading-relaxed text-white/40">
        <p className="font-medium text-white/60">Not medical advice.</p>
        <p className="mt-1">
          Guidance summarises public-health recommendations for India&apos;s CPCB AQI bands. If you have a
          respiratory or heart condition, follow your doctor&apos;s plan. If symptoms worsen during a pollution
          episode, seek medical help early.
        </p>
      </div>
    </div>
  );
}
