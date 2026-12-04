"use client";

import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui";
import type { GridArea } from "./CityMapInner";

const Inner = dynamic(() => import("./CityMapInner"), {
  ssr: false,
  loading: () => <Skeleton className="h-[460px] w-full" />,
});

export function CityMap({ areas, center, selected }: { areas: GridArea[]; center: [number, number]; selected?: number }) {
  if (!areas.length) {
    return (
      <div className="grid h-[460px] place-items-center rounded-2xl border border-white/[0.06] text-sm text-white/40">
        No forecast to map yet.
      </div>
    );
  }
  return (
    <div className="overflow-hidden rounded-2xl border border-white/[0.06]">
      <Inner areas={areas} center={center} selected={selected} />
    </div>
  );
}
