"use client";

import "leaflet/dist/leaflet.css";
import { Circle, CircleMarker, MapContainer, TileLayer, Tooltip } from "react-leaflet";
import { Fragment, useMemo, useState } from "react";
import { categoryFor, CATEGORY_STYLE, formatIST } from "@/lib/aqi";

export interface GridArea {
  area_id: number;
  name: string;
  lat: number;
  lon: number;
  current: number | null;
  times: string[];
  values: number[];
  lower: number[];
  upper: number[];
}

export default function CityMapInner({
  areas,
  center,
  selected,
}: {
  areas: GridArea[];
  center: [number, number];
  selected?: number;
}) {
  const [hour, setHour] = useState(0);
  const maxHours = Math.max(0, ...areas.map((a) => a.values.length - 1));
  const time = areas[0]?.times[hour];

  const bounds = useMemo(() => {
    if (!areas.length) return undefined;
    return areas.map((a) => [a.lat, a.lon]) as [number, number][];
  }, [areas]);

  return (
    <div className="relative">
      <MapContainer
        center={center}
        zoom={11}
        scrollWheelZoom={false}
        style={{ height: 460, width: "100%", background: "#0b0b0b" }}
        attributionControl={false}
        bounds={bounds as never}
        boundsOptions={{ padding: [40, 40] }}
      >
        <TileLayer
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        className="tile-dark"
      />
        {areas.map((a) => {
          const v = hour === 0 ? a.current ?? a.values[0] : a.values[hour];
          const s = CATEGORY_STYLE[categoryFor(v)];
          const r = 700 + Math.sqrt(Math.max(v ?? 20, 20)) * 62;
          return (
            <Fragment key={a.area_id}>
              <Circle
                center={[a.lat, a.lon]}
                radius={r * 1.55}
                pathOptions={{ stroke: false, fillColor: s.bg, fillOpacity: 0.13 }}
              />
              <Circle
                center={[a.lat, a.lon]}
                radius={r}
                pathOptions={{
                  color: s.bg,
                  weight: selected === a.area_id ? 3 : 1,
                  fillColor: s.bg,
                  fillOpacity: 0.32,
                }}
              >
                <Tooltip direction="top" opacity={1}>
                  <span className="font-semibold text-white">{a.name}</span>
                  <span className="ml-2 text-white/80">{v ?? "–"} AQI</span>
                  <span className="block text-[11px] text-white/45">
                    {categoryFor(v)} · range {a.lower[hour]}–{a.upper[hour]}
                  </span>
                </Tooltip>
              </Circle>
            </Fragment>
          );
        })}
        {areas.map((a) => (
          <CircleMarker
            key={`dot-${a.area_id}`}
            center={[a.lat, a.lon]}
            radius={3.5}
            pathOptions={{ color: "#ffffff", weight: 1.5, fillColor: "#0D0D0D", fillOpacity: 1 }}
          />
        ))}
      </MapContainer>

      <div className="pointer-events-none absolute bottom-3 left-3 right-3 z-[500]">
        <div className="pointer-events-auto rounded-xl border border-white/10 bg-ink-950/90 px-4 py-3 backdrop-blur">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[10px] uppercase tracking-wider text-white/40">
                {hour === 0 ? "Now" : "Forecast"}
              </p>
              <p className="text-sm font-medium">{time && hour > 0 ? formatIST(time) : "Latest observation"}</p>
            </div>
            <span className="text-xs text-white/40">
              {hour === 0 ? "observed" : `+${hour} h`}
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={maxHours}
            value={hour}
            onChange={(e) => setHour(Number(e.target.value))}
            className="mt-3 w-full accent-red-500"
            aria-label="Forecast hour"
          />
          <div className="mt-1 flex justify-between text-[10px] text-white/30">
            <span>now</span>
            <span>+12 h</span>
            <span>+24 h</span>
            <span>+36 h</span>
            <span>+48 h</span>
          </div>
        </div>
      </div>
    </div>
  );
}
