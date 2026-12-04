"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { CityPicker } from "./CityPicker";
import type { City } from "@/lib/types";

const NAV = [
  { href: "/", label: "Home" },
  { href: "/india", label: "India" },
  { href: "/forecast", label: "Forecast" },
  { href: "/map", label: "Map" },
  { href: "/advice", label: "Health" },
  { href: "/compare", label: "Compare" },
  { href: "/insights", label: "Insights" },
  { href: "/report", label: "Report" },
  { href: "/about", label: "About" },
];

function HeaderInner({ cities }: { cities: City[] }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const city = params.get("city") ?? cities[0]?.city_id ?? "delhi";
  const qs = `?city=${city}`;

  return (
    <header className="sticky top-0 z-[1000] border-b border-white/[0.06] bg-ink-950/85 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-4 px-4 sm:px-6 lg:px-8">
        <Link href={`/${qs}`} className="group flex items-center gap-2.5" aria-label="AirSense home">
          <span className="relative grid h-8 w-8 place-items-center rounded-lg bg-red-500 shadow-glow">
            <span className="h-2.5 w-2.5 rounded-full bg-white" />
            <span className="absolute h-5 w-5 animate-pulse-soft rounded-full border border-white/40" />
          </span>
          <span className="font-display text-lg font-semibold tracking-tight">
            Air<span className="text-red-500">Sense</span>
          </span>
        </Link>

        <nav className="ml-4 hidden flex-1 items-center gap-1 lg:flex" aria-label="Main">
          {NAV.map((item) => {
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={`${item.href}${qs}`}
                className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  active ? "bg-white/[0.07] text-white" : "text-white/55 hover:bg-white/[0.04] hover:text-white"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="ml-auto flex items-center gap-3">
          <CityPicker cities={cities} current={city} />
        </div>
      </div>

      <div className="flex gap-1 overflow-x-auto border-t border-white/[0.04] px-3 py-2 lg:hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {NAV.map((item) => {
          const active = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={`${item.href}${qs}`}
              className={`shrink-0 rounded-lg px-3 py-1.5 text-[13px] font-medium ${
                active ? "bg-red-500/15 text-red-300" : "text-white/55"
              }`}
            >
              {item.label}
            </Link>
          );
        })}
      </div>
    </header>
  );
}

export function SiteHeader({ cities }: { cities: City[] }) {
  return (
    <Suspense fallback={<div className="h-16 border-b border-white/[0.06]" />}>
      <HeaderInner cities={cities} />
    </Suspense>
  );
}
