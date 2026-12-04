"use client";

import "leaflet/dist/leaflet.css";
import { CircleMarker, GeoJSON, MapContainer, TileLayer, Tooltip } from "react-leaflet";
import Link from "next/link";
import { categoryFor, CATEGORY_STYLE } from "@/lib/aqi";
import type { City } from "@/lib/types";

export default function IndiaMapInner({
  cities,
  geo,
  selected,
}: {
  cities: City[];
  geo: GeoJSON.FeatureCollection;
  selected?: string;
}) {
  return (
    <MapContainer
      center={[22.5, 79]}
      zoom={4.4}
      minZoom={3.5}
      maxZoom={8}
      scrollWheelZoom={false}
      style={{ height: "100%", width: "100%", background: "#0b0b0b" }}
      attributionControl={false}
      zoomControl
    >
      <TileLayer
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        className="tile-dark"
      />
      <GeoJSON
        data={geo}
        style={{ color: "#3a3a3a", weight: 0.7, fillColor: "#151515", fillOpacity: 0.9 }}
      />
      {cities
        .filter((c) => c.current_aqi !== null)
        .map((c) => {
          const cat = categoryFor(c.current_aqi);
          const s = CATEGORY_STYLE[cat];
          const r = 10 + Math.sqrt(Math.max(c.current_aqi ?? 0, 20)) * 1.35;
          return (
            <CircleMarker
              key={c.city_id}
              center={[c.latitude, c.longitude]}
              radius={r}
              pathOptions={{
                color: selected === c.city_id ? "#ffffff" : s.bg,
                weight: selected === c.city_id ? 2.5 : 1.2,
                fillColor: s.bg,
                fillOpacity: 0.55,
              }}
            >
              <Tooltip direction="top" offset={[0, -6]} opacity={1}>
                <Link href={`/?city=${c.city_id}`} className="block no-underline">
                  <span className="font-semibold text-white">{c.name}</span>
                  <span className="ml-2 text-white/70">{c.current_aqi} AQI</span>
                  <span className="block text-[11px] text-white/45">
                    {cat} · {c.areas} neighbourhoods
                  </span>
                </Link>
              </Tooltip>
            </CircleMarker>
          );
        })}
    </MapContainer>
  );
}
