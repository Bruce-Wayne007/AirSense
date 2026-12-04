"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { City } from "@/lib/types";
import { categoryFor, CATEGORY_STYLE } from "@/lib/aqi";

export function CityPicker({ cities, current }: { cities: City[]; current: string }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const ref = useRef<HTMLDivElement>(null);

  const active = cities.find((c) => c.city_id === current) ?? cities[0];

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q
      ? cities.filter((c) => c.name.toLowerCase().includes(q) || (c.state ?? "").toLowerCase().includes(q))
      : cities;
  }, [cities, query]);

  function select(id: string) {
    const next = new URLSearchParams(params.toString());
    next.set("city", id);
    next.delete("area");
    router.push(`${pathname}?${next.toString()}`);
    setOpen(false);
    setQuery("");
  }

  function useLocation() {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition((pos) => {
      const { latitude, longitude } = pos.coords;
      let best = cities[0];
      let bestD = Infinity;
      for (const c of cities) {
        const d = (c.latitude - latitude) ** 2 + (c.longitude - longitude) ** 2;
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      if (best) select(best.city_id);
    });
  }

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((o) => !o)}
        className="btn-ghost h-10 max-w-[190px] px-3 text-sm"
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span
          className="h-2 w-2 shrink-0 rounded-full"
          style={{ background: CATEGORY_STYLE[categoryFor(active?.current_aqi ?? null)].bg }}
        />
        <span className="truncate">{active?.name ?? "Select city"}</span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" className="ml-1 shrink-0 opacity-60">
          <path d="m6 9 6 6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </button>

      {open && (
        <div className="absolute right-0 z-[1100] mt-2 w-72 overflow-hidden rounded-xl border border-white/10 bg-ink-900 shadow-2xl">
          <div className="border-b border-white/[0.06] p-2">
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search city…"
              className="w-full rounded-lg bg-white/[0.05] px-3 py-2 text-sm outline-none placeholder:text-white/30 focus:ring-1 focus:ring-red-500/50"
            />
          </div>
          <div className="max-h-72 overflow-y-auto py-1" role="listbox">
            {filtered.map((c) => {
              const style = CATEGORY_STYLE[categoryFor(c.current_aqi)];
              return (
                <button
                  key={c.city_id}
                  role="option"
                  aria-selected={c.city_id === current}
                  onClick={() => select(c.city_id)}
                  className={`flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm hover:bg-white/[0.05] ${
                    c.city_id === current ? "bg-white/[0.04]" : ""
                  }`}
                >
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: style.bg }} />
                  <span className="flex-1">
                    <span className="block font-medium">{c.name}</span>
                    <span className="block text-[11px] text-white/40">{c.state}</span>
                  </span>
                  <span className="text-xs tabular-nums text-white/60">{c.current_aqi ?? "–"}</span>
                </button>
              );
            })}
            {!filtered.length && <p className="px-3 py-6 text-center text-xs text-white/40">No city matches.</p>}
          </div>
          <button
            onClick={useLocation}
            className="flex w-full items-center gap-2 border-t border-white/[0.06] px-3 py-3 text-left text-xs text-white/60 hover:bg-white/[0.05]"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
              <path d="M12 21s7-6.1 7-11a7 7 0 1 0-14 0c0 4.9 7 11 7 11Z" stroke="currentColor" strokeWidth="1.8" />
              <circle cx="12" cy="10" r="2.5" stroke="currentColor" strokeWidth="1.8" />
            </svg>
            Use my location
          </button>
        </div>
      )}
    </div>
  );
}
