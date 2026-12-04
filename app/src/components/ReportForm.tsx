"use client";

import { useState } from "react";
import type { Area } from "@/lib/types";

const SCALE = [
  { v: 1, label: "Clear", hint: "No smell, sky visible" },
  { v: 2, label: "Slight", hint: "Faint haze or smell" },
  { v: 3, label: "Noticeable", hint: "Hazy, smoky smell" },
  { v: 4, label: "Strong", hint: "Heavy haze, strong smell" },
  { v: 5, label: "Severe", hint: "Choking, eyes sting" },
];

export function ReportForm({ areas, defaultArea }: { areas: Area[]; defaultArea?: number }) {
  const [areaId, setAreaId] = useState<number>(defaultArea ?? areas[0]?.area_id ?? 0);
  const [rating, setRating] = useState<number>(3);
  const [note, setNote] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">("idle");
  const [message, setMessage] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState("sending");
    try {
      const res = await fetch("/api/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ area_id: areaId, rating, note: note.trim() || null }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Could not save your report");
      setState("done");
      setMessage("Thanks - your report helps us sanity-check the forecast for this area.");
      setNote("");
    } catch (err) {
      setState("error");
      setMessage(err instanceof Error ? err.message : "Something went wrong");
    }
  }

  if (state === "done") {
    return (
      <div className="card card-pad text-center">
        <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-emerald-500/15 text-2xl">✓</div>
        <p className="mt-4 font-display text-xl font-semibold">Report received</p>
        <p className="mx-auto mt-2 max-w-sm text-sm text-white/50">{message}</p>
        <button onClick={() => setState("idle")} className="btn-ghost mt-6">Send another</button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="card card-pad space-y-6">
      <div>
        <label htmlFor="area" className="label">Neighbourhood</label>
        <select
          id="area"
          value={areaId}
          onChange={(e) => setAreaId(Number(e.target.value))}
          className="mt-2 w-full appearance-none rounded-xl border border-white/10 bg-ink-900 px-3 py-2.5 text-sm outline-none focus:border-red-500/50"
        >
          {areas.map((a) => (
            <option key={a.area_id} value={a.area_id}>{a.name}</option>
          ))}
        </select>
      </div>

      <fieldset>
        <legend className="label">Smoke, smell or visibility</legend>
        <div className="mt-2 grid grid-cols-5 gap-2">
          {SCALE.map((s) => (
            <button
              key={s.v}
              type="button"
              onClick={() => setRating(s.v)}
              className={`rounded-xl border p-2 text-center transition-colors ${
                rating === s.v ? "border-red-500 bg-red-500/10" : "border-white/[0.08] hover:border-white/20"
              }`}
              aria-pressed={rating === s.v}
            >
              <span className="block text-lg font-semibold">{s.v}</span>
              <span className="mt-0.5 block text-[10px] text-white/60">{s.label}</span>
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs text-white/35">{SCALE.find((s) => s.v === rating)?.hint}</p>
      </fieldset>

      <div>
        <label htmlFor="note" className="label">Anything else? (optional)</label>
        <textarea
          id="note"
          value={note}
          onChange={(e) => setNote(e.target.value.slice(0, 280))}
          rows={3}
          placeholder="e.g. smoke from a nearby fire, strong smell near the market"
          className="mt-2 w-full resize-none rounded-xl border border-white/10 bg-ink-900 px-3 py-2.5 text-sm outline-none placeholder:text-white/25 focus:border-red-500/50"
        />
        <p className="mt-1 text-right text-[11px] text-white/30">{note.length}/280</p>
      </div>

      {state === "error" && <p className="text-sm text-red-400">{message}</p>}

      <button type="submit" disabled={state === "sending"} className="btn-primary w-full disabled:opacity-60">
        {state === "sending" ? "Sending…" : "Submit report"}
      </button>
      <p className="text-center text-[11px] text-white/30">
        Reports are anonymous. We store a hashed device fingerprint only to prevent spam.
      </p>
    </form>
  );
}
