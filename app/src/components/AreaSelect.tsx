"use client";

import { useMemo, useRef, useState, useEffect } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { Area } from "@/lib/types";
import { categoryFor, CATEGORY_STYLE } from "@/lib/aqi";

export function AreaSelect({
  cityId, areas, current, param = "area", placeholder = "Choose a neighbourhood",
}: {
  cityId: string;
  areas: Area[];
  current?: number;
  param?: string;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  const active = areas.find((a) => a.area_id === current);
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? areas.filter((a) => a.name.toLowerCase().includes(s)) : areas;
  }, [areas, q]);

  function select(id: number) {
    const next = new URLSearchParams(params.toString());
    next.set("city", cityId);
    next.set(param, String(id));
    router.push(`${pathname}?${next.toString()}`);
    setOpen(false);
  }

  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} className="btn-ghost h-10 px-3 text-sm" aria-expanded={open}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" className="opacity-60">
          <path d="M12 21s7-6.1 7-11a7 7 0 1 0-14 0c0 4.9 7 11 7 11Z" stroke="currentColor" strokeWidth="1.7" />
          <circle cx="12" cy="10" r="2.4" stroke="currentColor" strokeWidth="1.7" />
        </svg>
        <span className="max-w-[160px] truncate">{active?.name ?? placeholder}</span>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" className="opacity-50">
          <path d="m6 9 6 6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </button>
      {open && (
        <div className="absolute left-0 z-[1100] mt-2 w-72 overflow-hidden rounded-xl border border-white/10 bg-ink-900 shadow-2xl">
          <div className="border-b border-white/[0.06] p-2">
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search neighbourhood…"
              className="w-full rounded-lg bg-white/[0.05] px-3 py-2 text-sm outline-none placeholder:text-white/30 focus:ring-1 focus:ring-red-500/50"
            />
          </div>
          <div className="max-h-72 overflow-y-auto py-1">
            {filtered.map((a) => (
              <button
                key={a.area_id}
                onClick={() => select(a.area_id)}
                className="flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm hover:bg-white/[0.05]"
              >
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: CATEGORY_STYLE[categoryFor(a.aqi)].bg }} />
                <span className="flex-1 truncate">{a.name}</span>
                <span className="text-xs tabular-nums text-white/50">{a.aqi ?? "–"}</span>
              </button>
            ))}
            {!filtered.length && <p className="px-3 py-6 text-center text-xs text-white/40">No match.</p>}
          </div>
        </div>
      )}
    </div>
  );
}
