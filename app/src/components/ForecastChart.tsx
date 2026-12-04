"use client";

import { useMemo, useState } from "react";
import type { ForecastPoint } from "@/lib/types";
import { categoryFor, CATEGORY_STYLE, formatIST, hourLabel } from "@/lib/aqi";

const W = 760;
const H = 300;
const PAD = { top: 24, right: 16, bottom: 34, left: 44 };

/**
 * 48-hour forecast: red line with a shaded uncertainty band, day separators,
 * hover crosshair and click-to-select for the "Why?" panel.
 */
export function ForecastChart({
  points,
  selected,
  onSelect,
  tz = "Asia/Kolkata",
  height = 300,
}: {
  points: ForecastPoint[];
  selected?: number;
  onSelect?: (index: number) => void;
  tz?: string;
  height?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);

  const { xs, ys, band, line, ticks, yMax } = useMemo(() => {
    const n = Math.max(points.length - 1, 1);
    const yMax = Math.max(150, Math.ceil((Math.max(...points.map((p) => p.upper_bound), 100) * 1.12) / 50) * 50);
    const x = (i: number) => PAD.left + (i / n) * (W - PAD.left - PAD.right);
    const y = (v: number) => PAD.top + (1 - v / yMax) * (H - PAD.top - PAD.bottom);

    const upper = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(p.upper_bound)}`);
    const lower = points.map((p, i) => `L${x(points.length - 1 - i)},${y(points[points.length - 1 - i].lower_bound)}`);
    const band = `${upper.join(" ")} ${lower.join(" ")} Z`;
    const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(p.predicted_aqi)}`).join(" ");

    const hourTicks: number[] = [];
    points.forEach((p, i) => {
      const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: tz }).format(new Date(p.target_time)));
      if (h % 6 === 0) hourTicks.push(i);
    });
    const yTicks = [0, 50, 100, 200, 300, 400, 500].filter((v) => v <= yMax);
    return { xs: x, ys: y, band, line, ticks: { hourTicks, yTicks }, yMax };
  }, [points, tz]);

  if (!points.length) return null;
  const active = hover ?? selected ?? 0;
  const p = points[active];
  const s = CATEGORY_STYLE[categoryFor(p.predicted_aqi)];

  function handleMove(e: React.PointerEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const rel = ((e.clientX - rect.left) / rect.width) * W;
    const n = Math.max(points.length - 1, 1);
    const i = Math.round(((rel - PAD.left) / (W - PAD.left - PAD.right)) * n);
    setHover(Math.max(0, Math.min(points.length - 1, i)));
  }

  return (
    <div className="relative w-full">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full"
        style={{ height: "auto" }}
        onPointerMove={handleMove}
        onPointerLeave={() => setHover(null)}
        onClick={() => onSelect?.(active)}
        role="img"
        aria-label="48 hour AQI forecast chart"
      >
        <defs>
          <linearGradient id="band" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#E10600" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#E10600" stopOpacity="0.03" />
          </linearGradient>
          <linearGradient id="line" x1="0" x2="1" y1="0" y2="0">
            <stop offset="0%" stopColor="#FF837A" />
            <stop offset="100%" stopColor="#E10600" />
          </linearGradient>
        </defs>

        {ticks.yTicks.map((v) => (
          <g key={v}>
            <line x1={PAD.left} x2={W - PAD.right} y1={ys(v)} y2={ys(v)} stroke="rgba(255,255,255,0.06)" strokeDasharray="3 5" />
            <text x={PAD.left - 8} y={ys(v) + 4} textAnchor="end" fontSize="10" fill="rgba(255,255,255,0.35)">
              {v}
            </text>
          </g>
        ))}

        {ticks.hourTicks.map((i) => (
          <g key={i}>
            <line x1={xs(i)} x2={xs(i)} y1={PAD.top} y2={H - PAD.bottom} stroke="rgba(255,255,255,0.05)" />
            <text x={xs(i)} y={H - 12} textAnchor="middle" fontSize="10" fill="rgba(255,255,255,0.35)">
              {hourLabel(points[i].target_time, tz)}
            </text>
          </g>
        ))}

        <path d={band} fill="url(#band)" />
        <path d={line} fill="none" stroke="url(#line)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />

        {selected !== undefined && selected < points.length && (
          <line x1={xs(selected)} x2={xs(selected)} y1={PAD.top} y2={H - PAD.bottom} stroke="#E10600" strokeOpacity="0.5" strokeDasharray="4 4" />
        )}

        <circle cx={xs(active)} cy={ys(p.predicted_aqi)} r="5" fill="#fff" stroke="#E10600" strokeWidth="3" />
        <g transform={`translate(${Math.min(Math.max(xs(active) - 62, 4), W - 128)}, ${Math.max(ys(p.predicted_aqi) - 62, 4)})`}>
          <rect width="124" height="48" rx="10" fill="#0D0D0D" stroke="rgba(255,255,255,0.14)" />
          <text x="10" y="18" fontSize="11" fill="rgba(255,255,255,0.5)">
            {formatIST(p.target_time, tz)}
          </text>
          <text x="10" y="37" fontSize="14" fontWeight="600" fill="#fff">
            AQI {p.predicted_aqi}
          </text>
          <text x="86" y="37" fontSize="10" fill={s.bg}>
            {categoryFor(p.predicted_aqi)}
          </text>
        </g>
      </svg>
    </div>
  );
}
