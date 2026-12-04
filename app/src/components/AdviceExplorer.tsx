"use client";

import { useState } from "react";
import { ACTIVITIES, bestWindow, categoryFor, formatIST, type ActivityId } from "@/lib/aqi";
import { AqiBadge } from "./ui";
import type { AdviceProfile, ForecastPoint } from "@/lib/types";

const ICONS: Record<string, string> = {
  run: "🏃", child: "🧒", elder: "🧓", lungs: "🫁", bike: "🛵",
};

export function AdviceExplorer({
  profiles,
  points,
  currentAqi,
}: {
  profiles: AdviceProfile[];
  points: ForecastPoint[];
  currentAqi: number | null;
}) {
  const [profileId, setProfileId] = useState(profiles[0]?.profile_id ?? "runner");
  const [activity, setActivity] = useState<ActivityId>("run");
  const profile = profiles.find((p) => p.profile_id === profileId) ?? profiles[0];
  const category = categoryFor(currentAqi);
  const block = profile?.advice_text?.[category] ?? { do: [], dont: [] };
  const window = bestWindow(points, activity);
  const windows = ACTIVITIES.map((a) => ({ ...a, w: bestWindow(points, a.id) })).filter((x) => x.w);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        {profiles.map((p) => (
          <button
            key={p.profile_id}
            onClick={() => setProfileId(p.profile_id)}
            className={`flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-medium transition-colors ${
              p.profile_id === profileId
                ? "border-red-500/50 bg-red-500/10 text-white"
                : "border-white/[0.07] bg-white/[0.02] text-white/60 hover:border-white/20"
            }`}
          >
            <span>{ICONS[p.icon ?? ""] ?? "•"}</span>
            {p.name}
          </button>
        ))}
      </div>

      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <div className="card card-pad">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="label">{profile?.name} today</p>
              <p className="mt-1 text-sm text-white/50">{profile?.description}</p>
            </div>
            <AqiBadge aqi={currentAqi} />
          </div>

          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-emerald-500/15 bg-emerald-500/[0.04] p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-emerald-400/80">Do</p>
              <ul className="mt-3 space-y-2.5 text-sm text-white/80">
                {block.do.map((t) => (
                  <li key={t} className="flex gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
                    {t}
                  </li>
                ))}
              </ul>
            </div>
            <div className="rounded-xl border border-red-500/20 bg-red-500/[0.04] p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-red-400">Avoid</p>
              <ul className="mt-3 space-y-2.5 text-sm text-white/80">
                {block.dont.map((t) => (
                  <li key={t} className="flex gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-red-500" />
                    {t}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>

        <div className="card card-pad">
          <p className="label">Best time window</p>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {ACTIVITIES.map((a) => (
              <button
                key={a.id}
                onClick={() => setActivity(a.id)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium ${
                  activity === a.id ? "bg-red-500 text-white" : "bg-white/[0.05] text-white/55 hover:bg-white/10"
                }`}
              >
                {a.label}
              </button>
            ))}
          </div>

          {window ? (
            <div className="mt-5">
              <p className="font-display text-3xl font-semibold">
                {formatIST(window.start, "Asia/Kolkata", { hour: "numeric", minute: "2-digit" })}
                <span className="text-white/30"> – </span>
                {formatIST(window.end, "Asia/Kolkata", { hour: "numeric", minute: "2-digit" })}
              </p>
              <p className="mt-1 text-sm text-white/45">{formatIST(window.start, "Asia/Kolkata", { weekday: "short", day: "numeric", month: "short" })}</p>
              <p className="mt-3 flex items-center gap-2">
                <span className="text-2xl font-semibold tabular-nums">{window.avgAqi}</span>
                <AqiBadge aqi={window.avgAqi} />
              </p>
            </div>
          ) : (
            <p className="mt-5 text-sm text-white/45">No forecast available.</p>
          )}

          <div className="mt-6 space-y-2 border-t border-white/[0.06] pt-4">
            <p className="label">Other activities</p>
            {windows.map((x) => (
              <div key={x.id} className="flex items-center justify-between text-sm">
                <span className="text-white/60">{x.emoji} {x.label}</span>
                <span className="tabular-nums text-white/85">
                  {formatIST(x.w!.start, "Asia/Kolkata", { hour: "numeric", minute: "2-digit" })} · {x.w!.avgAqi}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
