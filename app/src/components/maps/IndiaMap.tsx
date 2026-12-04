"use client";

import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui";
import type { City } from "@/lib/types";

const Inner = dynamic(() => import("./IndiaMapInner"), {
  ssr: false,
  loading: () => <Skeleton className="h-full w-full" />,
});

export function IndiaMap(props: { cities: City[]; geo: GeoJSON.FeatureCollection; selected?: string }) {
  return (
    <div className="h-[420px] w-full overflow-hidden rounded-2xl sm:h-[520px]">
      <Inner {...props} />
    </div>
  );
}
