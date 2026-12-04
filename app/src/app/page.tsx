import Link from "next/link";
import { getAreas, getCity, getCityForecast, getForecast, getForecastMeta, resolveCity } from "@/lib/queries";
import { bestWindow, categoryFor, categoryStyle, hourLabel, oneLineAdvice, relativeHours, formatIST } from "@/lib/aqi";
import { AqiBadge, EmptyState, Freshness, SectionTitle } from "@/components/ui";
import { AreaSelect } from "@/components/AreaSelect";

export const dynamic = "force-dynamic";

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ city?: string; area?: string }>;
}) {
  const sp = await searchParams;
  const cityId = await resolveCity(sp.city);
  const [city, areas, meta] = await Promise.all([getCity(cityId), getAreas(cityId), getForecastMeta(cityId)]);

  if (!city) {
    return <EmptyState title="No cities configured" body="Run the ingestion pipeline to register cities." />;
  }

  const selected = areas.find((a) => String(a.area_id) === sp.area) ?? areas[0];
  const bundle = selected ? await getForecast(selected.area_id) : null;
  const cityForecast = await getCityForecast(cityId);
  const points = bundle?.points ?? [];
  const window = bestWindow(points, "run");
  const worst = [...areas].filter((a) => a.aqi !== null).sort((a, b) => (b.aqi ?? 0) - (a.aqi ?? 0))[0];
  const currentAqi = selected?.aqi ?? city.current_aqi;
  const style = categoryStyle(currentAqi);
  const next6 = points.slice(0, 6);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-3 animate-fade-up">
        <div>
          <p className="label">{city.name}, {city.state}</p>
          <h1 className="h1 mt-1">Know the air on your street</h1>
          <p className="mt-2 max-w-xl text-sm text-white/50">
            Neighbourhood-level forecasts for the next 48 hours, translated into advice you can act on.
          </p>
        </div>
        <Freshness issuedAt={meta.issuedAt} stale={meta.stale} observedAt={meta.observedAt} href={`/about?city=${cityId}`} />
      </div>

      {/* ---------------- hero card ---------------- */}
      <section className="card card-pad relative overflow-hidden animate-fade-up">
        <div
          className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full blur-3xl"
          style={{ background: `${style.bg}22` }}
        />
        <div className="relative grid gap-8 lg:grid-cols-[1.1fr_1fr]">
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <AreaSelect cityId={cityId} areas={areas} current={selected?.area_id} />
              <span className="chip">CPCB AQI</span>
              {selected?.is_estimated && <span className="chip">modelled estimate</span>}
            </div>

            <div className="mt-6 flex items-end gap-4">
              <span
                className="font-display text-[92px] font-semibold leading-[0.85] tracking-tight tabular-nums sm:text-[120px]"
                style={{ color: style.bg }}
              >
                {currentAqi ?? "–"}
              </span>
              <div className="mb-3">
                <AqiBadge aqi={currentAqi} />
                <p className="mt-2 text-xs text-white/40">
                  {selected?.timestamp ? `Observed ${relativeHours(selected.timestamp)}` : "No observation"}
                </p>
              </div>
            </div>

            <p className="mt-4 max-w-md text-[15px] leading-relaxed text-white/75">{oneLineAdvice(currentAqi)}</p>

            <div className="mt-6 flex flex-wrap gap-2">
              <Link href={`/forecast?city=${cityId}&area=${selected?.area_id ?? ""}`} className="btn-primary">
                48-hour forecast
              </Link>
              <Link href={`/advice?city=${cityId}&area=${selected?.area_id ?? ""}`} className="btn-ghost">
                Health advice
              </Link>
              <Link href={`/map?city=${cityId}`} className="btn-ghost">
                Neighbourhood map
              </Link>
            </div>
          </div>

          {/* next 6 hours */}
          <div className="rounded-xl border border-white/[0.06] bg-black/20 p-4">
            <div className="flex items-center justify-between">
              <p className="label">Next 6 hours</p>
              <span className="text-[11px] text-white/35">{city.name} city average</span>
            </div>
            <div className="mt-4 grid grid-cols-6 gap-1.5">
              {next6.length ? (
                next6.map((p) => {
                  const s = categoryStyle(p.predicted_aqi);
                  // Bars are scaled to the window's own range (with a floor) so
                  // small hour-to-hour differences stay visible.
                  const vals = next6.map((x) => x.predicted_aqi);
                  const lo = Math.min(...vals);
                  const hi = Math.max(...vals);
                  const h = 30 + 70 * ((p.predicted_aqi - lo) / Math.max(hi - lo, 8));
                  return (
                    <div key={p.target_time} className="flex flex-col items-center gap-2">
                      <span className="text-[11px] tabular-nums text-white/70">{p.predicted_aqi}</span>
                      <div className="flex h-24 w-full items-end rounded-md bg-white/[0.03]">
                        <div className="w-full rounded-md" style={{ height: `${h}%`, background: s.bg }} />
                      </div>
                      <span className="text-[10px] text-white/35">{hourLabel(p.target_time)}</span>
                    </div>
                  );
                })
              ) : (
                <p className="col-span-6 py-8 text-center text-xs text-white/40">
                  No forecast published for this city yet.
                </p>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* ---------------- three tiles ---------------- */}
      <section className="grid gap-4 md:grid-cols-3">
        <div className="card card-pad">
          <p className="label">Cleanest window</p>
          {window ? (
            <>
              <p className="mt-2 font-display text-2xl font-semibold">{formatIST(window.start, "Asia/Kolkata", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</p>
              <p className="mt-1 text-sm text-white/50">to {formatIST(window.end, "Asia/Kolkata", { hour: "numeric", minute: "2-digit" })}</p>
              <p className="mt-3 flex items-center gap-2 text-sm">
                <AqiBadge aqi={window.avgAqi} /> <span className="text-white/45">for a run</span>
              </p>
            </>
          ) : (
            <p className="mt-3 text-sm text-white/45">Not enough forecast data.</p>
          )}
        </div>

        <div className="card card-pad">
          <p className="label">Most polluted area now</p>
          {worst ? (
            <>
              <p className="mt-2 font-display text-2xl font-semibold">{worst.name}</p>
              <p className="mt-3 flex items-center gap-2">
                <span className="text-3xl font-semibold tabular-nums" style={{ color: categoryStyle(worst.aqi).bg }}>
                  {worst.aqi}
                </span>
                <AqiBadge aqi={worst.aqi} />
              </p>
              <Link href={`/forecast?city=${cityId}&area=${worst.area_id}`} className="mt-3 inline-block text-xs text-white/45 hover:text-white">
                See its forecast →
              </Link>
            </>
          ) : (
            <p className="mt-3 text-sm text-white/45">No readings yet.</p>
          )}
        </div>

        <div className="card card-pad">
          <p className="label">City today</p>
          <p className="mt-2 font-display text-2xl font-semibold tabular-nums">{city.current_aqi ?? "–"} AQI</p>
          <p className="mt-1 text-sm text-white/50">{categoryFor(city.current_aqi)} across {areas.length} neighbourhoods</p>
          <div className="mt-4 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
            <div
              className="h-full rounded-full"
              style={{ width: `${Math.min(100, ((city.current_aqi ?? 0) / 400) * 100)}%`, background: categoryStyle(city.current_aqi).bg }}
            />
          </div>
          <p className="mt-3 text-xs text-white/35">
            48 h peak {cityForecast.length ? Math.max(...cityForecast.map((p) => p.predicted_aqi)) : "–"} · data quality{" "}
            {city.data_quality_score ?? "–"}%
          </p>
        </div>
      </section>

      {/* ---------------- areas ---------------- */}
      <section>
        <SectionTitle
          title="Neighbourhoods"
          subtitle="Tap an area to see its 48-hour forecast and the reasons behind it."
          action={<Link href={`/compare?city=${cityId}`} className="text-sm text-white/50 hover:text-white">Compare →</Link>}
        />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {areas.map((a) => {
            const s = categoryStyle(a.aqi);
            const active = a.area_id === selected?.area_id;
            return (
              <Link
                key={a.area_id}
                href={`/forecast?city=${cityId}&area=${a.area_id}`}
                className={`card group flex items-center justify-between p-4 transition-colors ${
                  active ? "border-red-500/40" : "hover:border-white/15"
                }`}
              >
                <div>
                  <p className="font-medium">{a.name}</p>
                  <p className="mt-1 text-xs text-white/40">
                    {a.pm25 !== null ? `PM2.5 ${Math.round(a.pm25)} µg/m³` : "no reading"}
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-display text-2xl font-semibold tabular-nums" style={{ color: s.bg }}>
                    {a.aqi ?? "–"}
                  </p>
                  <p className="text-[10px] text-white/35">{categoryFor(a.aqi)}</p>
                </div>
              </Link>
            );
          })}
        </div>
      </section>
    </div>
  );
}
