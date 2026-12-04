import type { Metadata } from "next";
import { getCity, getInsights, resolveCity } from "@/lib/queries";
import { categoryStyle, categoryFor } from "@/lib/aqi";
import { EmptyState, SectionTitle } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Insights" };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function Bars({ data, label }: { data: { label: string; value: number }[]; label: string }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <div className="flex h-44 items-stretch gap-1.5" role="img" aria-label={label}>
      {data.map((d) => {
        const s = categoryStyle(d.value);
        return (
          <div key={d.label} className="group flex h-full min-w-0 flex-1 flex-col items-center gap-1.5">
            <span className="text-[10px] tabular-nums text-white/0 transition-colors group-hover:text-white/70">
              {d.value}
            </span>
            <div className="flex w-full flex-1 items-end">
              <div
                className="w-full rounded-t-[3px] transition-opacity group-hover:opacity-90"
                style={{ height: `${Math.max(3, (d.value / max) * 100)}%`, background: s.bg }}
              />
            </div>
            <span className="text-[9px] text-white/35">{d.label}</span>
          </div>
        );
      })}
    </div>
  );
}

export default async function InsightsPage({
  searchParams,
}: {
  searchParams: Promise<{ city?: string }>;
}) {
  const sp = await searchParams;
  const cityId = await resolveCity(sp.city);
  const [city, data] = await Promise.all([getCity(cityId), getInsights(cityId)]);
  if (!city) return <EmptyState title="City not available" body="Pick another city." />;
  if (!data.byHour.length) return <EmptyState title="Not enough history" body="Run the ingestion pipeline to build insights." />;

  const worstHour = [...data.byHour].sort((a, b) => b.aqi - a.aqi)[0];
  const bestHour = [...data.byHour].sort((a, b) => a.aqi - b.aqi)[0];
  const worstMonth = [...data.byMonth].sort((a, b) => b.aqi - a.aqi)[0];
  const festival = data.festival.find((f) => f.festival);
  const normal = data.festival.find((f) => !f.festival);
  const windLow = data.wind[0];
  const windHigh = data.wind[data.wind.length - 1];

  const heat = new Map(data.byDow.map((d) => [`${d.dow}-${d.hour}`, d.aqi]));
  const heatValues = data.byDow.map((d) => d.aqi);
  const heatMax = Math.max(...heatValues, 1);
  const heatMin = Math.min(...heatValues);

  return (
    <div className="space-y-8">
      <div>
        <p className="label">Insights · {city.name}</p>
        <h1 className="h1 mt-1">What drives the air here</h1>
        <p className="mt-2 max-w-2xl text-sm text-white/50">
          Twelve months of hourly modelled data, aggregated by hour, season, festival calendar and wind.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { k: "Dirtiest hour", v: `${worstHour.hour}:00`, h: `${worstHour.aqi} AQI average` },
          { k: "Cleanest hour", v: `${bestHour.hour}:00`, h: `${bestHour.aqi} AQI average` },
          { k: "Worst month", v: MONTHS[worstMonth.month - 1], h: `${worstMonth.aqi} AQI average` },
          {
            k: "Festival effect",
            v: festival && normal ? `${festival.aqi - normal.aqi > 0 ? "+" : ""}${festival.aqi - normal.aqi}` : "–",
            h: "AQI vs non-festival days",
          },
        ].map((s) => (
          <div key={s.k} className="card card-pad">
            <p className="label">{s.k}</p>
            <p className="mt-2 font-display text-2xl font-semibold">{s.v}</p>
            <p className="mt-1 text-xs text-white/40">{s.h}</p>
          </div>
        ))}
      </div>

      <section className="grid gap-4 lg:grid-cols-2">
        <div className="card card-pad">
          <SectionTitle title="By hour of day" subtitle="Evening inversions and traffic peaks stand out." />
          <Bars data={data.byHour.map((h) => ({ label: String(h.hour).padStart(2, "0"), value: h.aqi }))} label="AQI by hour" />
        </div>
        <div className="card card-pad">
          <SectionTitle title="By month" subtitle="Winter pollution versus monsoon washout." />
          <Bars data={data.byMonth.map((m) => ({ label: MONTHS[m.month - 1], value: m.aqi }))} label="AQI by month" />
        </div>
      </section>

      <section className="card card-pad">
        <SectionTitle title="Weekly heatmap" subtitle="Average AQI for every day-of-week and hour." />
        <div className="overflow-x-auto">
          <div className="min-w-[640px]">
            <div className="grid" style={{ gridTemplateColumns: "48px repeat(24, minmax(0,1fr))" }}>
              <div />
              {Array.from({ length: 24 }).map((_, h) => (
                <div key={h} className="pb-1 text-center text-[9px] text-white/30">
                  {h % 3 === 0 ? h : ""}
                </div>
              ))}
              {DAYS.map((d, di) => (
                <div key={d} className="contents">
                  <div className="flex items-center text-[10px] text-white/40">{d}</div>
                  {Array.from({ length: 24 }).map((_, h) => {
                    const v = heat.get(`${di + 1}-${h}`) ?? 0;
                    const t = (v - heatMin) / Math.max(1, heatMax - heatMin);
                    return (
                      <div
                        key={h}
                        title={`${d} ${h}:00 · ${v} AQI`}
                        className="m-[1px] h-5 rounded-[2px]"
                        style={{ background: `rgba(225,6,0,${0.08 + t * 0.85})` }}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
            <div className="mt-2 flex items-center justify-end gap-2 text-[10px] text-white/35">
              <span>{heatMin}</span>
              <span className="h-2 w-24 rounded-full bg-gradient-to-r from-red-500/10 to-red-500" />
              <span>{heatMax}</span>
            </div>
          </div>
        </div>
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <div className="card card-pad">
          <SectionTitle title="Wind effect" subtitle="Stronger wind disperses pollution; calm air traps it." />
          <Bars data={data.wind.map((w) => ({ label: w.bucket, value: w.aqi }))} label="AQI by wind speed" />
          <p className="mt-3 text-xs text-white/40">
            {windLow && windHigh
              ? `Calm hours average ${windLow.aqi} AQI versus ${windHigh.aqi} when winds exceed 12 km/h - a ${Math.round(((windLow.aqi - windHigh.aqi) / Math.max(windLow.aqi, 1)) * 100)}% difference.`
              : ""}
          </p>
        </div>
        <div className="card card-pad">
          <SectionTitle title="Festival impact" subtitle="Fireworks, lamps and gatherings versus ordinary days." />
          <div className="space-y-4 pt-2">
            {data.festival.map((f) => (
              <div key={String(f.festival)}>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-white/70">{f.festival ? "Festival days" : "Other days"}</span>
                  <span className="tabular-nums">{f.aqi} AQI</span>
                </div>
                <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-white/[0.06]">
                  <div className="h-full rounded-full" style={{ width: `${Math.min(100, (f.aqi / 400) * 100)}%`, background: categoryStyle(f.aqi).bg }} />
                </div>
                <p className="mt-1 text-[10px] text-white/30">{f.n.toLocaleString()} area-hours · {categoryFor(f.aqi)}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="card card-pad">
        <SectionTitle title="Worst neighbourhoods" subtitle="90-day average AQI." />
        <div className="space-y-2">
          {data.worst.map((w) => (
            <div key={w.name} className="flex items-center gap-3">
              <span className="w-40 truncate text-sm text-white/70">{w.name}</span>
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-white/[0.06]">
                <div className="h-full rounded-full" style={{ width: `${Math.min(100, (w.aqi / Math.max(...data.worst.map((x) => x.aqi))) * 100)}%`, background: categoryStyle(w.aqi).bg }} />
              </div>
              <span className="w-10 text-right text-sm tabular-nums">{w.aqi}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
