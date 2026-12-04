import type { Metadata } from "next";
import { getAreas, getCity, getReportStats, resolveCity } from "@/lib/queries";
import { ReportForm } from "@/components/ReportForm";
import { EmptyState } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Report what you see" };

export default async function ReportPage({
  searchParams,
}: {
  searchParams: Promise<{ city?: string; area?: string }>;
}) {
  const sp = await searchParams;
  const cityId = await resolveCity(sp.city);
  const [city, areas, stats] = await Promise.all([getCity(cityId), getAreas(cityId), getReportStats(cityId)]);
  if (!city) return <EmptyState title="City not available" body="Pick another city." />;

  const defaultArea = areas.find((a) => String(a.area_id) === sp.area)?.area_id ?? areas[0]?.area_id;

  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_0.9fr]">
      <div>
        <p className="label">Resident reports · {city.name}</p>
        <h1 className="h1 mt-1">Tell us what the air looks like</h1>
        <p className="mt-2 max-w-xl text-sm text-white/50">
          Ten seconds is enough. Reports help us sanity-check the forecast and spot local sources the models
          miss.
        </p>
        <div className="mt-6">
          <ReportForm areas={areas} defaultArea={defaultArea} />
        </div>
      </div>

      <aside className="space-y-4">
        <div className="card card-pad">
          <p className="label">This city so far</p>
          <div className="mt-4 grid grid-cols-3 gap-3 text-center">
            <div>
              <p className="font-display text-3xl font-semibold text-red-500">{stats.total}</p>
              <p className="mt-1 text-[11px] text-white/40">all time</p>
            </div>
            <div>
              <p className="font-display text-3xl font-semibold">{stats.today}</p>
              <p className="mt-1 text-[11px] text-white/40">last 24 h</p>
            </div>
            <div>
              <p className="font-display text-3xl font-semibold">{stats.avgRating ?? "–"}</p>
              <p className="mt-1 text-[11px] text-white/40">avg severity</p>
            </div>
          </div>
        </div>

        <div className="card card-pad text-sm text-white/55">
          <p className="font-medium text-white">How reports are used</p>
          <ul className="mt-3 space-y-2 text-[13px]">
            <li>Stored per city and neighbourhood.</li>
            <li>Compared with the model&apos;s AQI to flag systematic under- or over-prediction.</li>
            <li>Included as a feature in the next offline retraining run.</li>
            <li>Never shown as a measurement - always labelled &quot;resident report&quot;.</li>
          </ul>
        </div>
      </aside>
    </div>
  );
}
