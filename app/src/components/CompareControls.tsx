"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo } from "react";

export interface AreaOption {
  area_id: number;
  name: string;
  city_id: string;
  city_name: string;
  aqi: number | null;
}

export function CompareControls({
  areas, a, b,
}: { areas: AreaOption[]; a: number; b: number }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  const grouped = useMemo(() => {
    const map = new Map<string, AreaOption[]>();
    for (const x of areas) {
      if (!map.has(x.city_name)) map.set(x.city_name, []);
      map.get(x.city_name)!.push(x);
    }
    return [...map.entries()];
  }, [areas]);

  function set(key: "a" | "b", value: string) {
    const next = new URLSearchParams(params.toString());
    next.set(key, value);
    router.push(`${pathname}?${next.toString()}`);
  }

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {(["a", "b"] as const).map((key) => (
        <label key={key} className="block">
          <span className="label">{key === "a" ? "Left" : "Right"}</span>
          <select
            value={key === "a" ? a : b}
            onChange={(e) => set(key, e.target.value)}
            className="mt-1.5 w-full appearance-none rounded-xl border border-white/10 bg-ink-800 px-3 py-2.5 text-sm outline-none focus:border-red-500/50"
          >
            {grouped.map(([city, list]) => (
              <optgroup key={city} label={city}>
                {list.map((x) => (
                  <option key={x.area_id} value={x.area_id}>
                    {x.name} ({x.aqi ?? "–"})
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
      ))}
    </div>
  );
}
