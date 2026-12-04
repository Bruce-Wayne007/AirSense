import Link from "next/link";
import { categoryFor, CATEGORY_STYLE, formatIST } from "@/lib/aqi";
import type { AqiCategory } from "@/lib/types";

export function AqiBadge({ aqi, className = "" }: { aqi: number | null; className?: string }) {
  const cat = categoryFor(aqi);
  const s = CATEGORY_STYLE[cat];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${className}`}
      style={{ background: s.bg, color: s.fg }}
    >
      {cat}
    </span>
  );
}

export function CategoryPill({ category }: { category: AqiCategory }) {
  const s = CATEGORY_STYLE[category];
  return (
    <span
      className="inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold"
      style={{ background: s.bg, color: s.fg }}
    >
      {category}
    </span>
  );
}

export function SectionTitle({
  title, subtitle, action,
}: { title: string; subtitle?: string; action?: React.ReactNode }) {
  return (
    <div className="mb-4 flex items-end justify-between gap-4">
      <div>
        <h2 className="h2">{title}</h2>
        {subtitle && <p className="mt-1 text-sm text-white/45">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

export function EmptyState({ title, body }: { title: string; body: string }) {
  return (
    <div className="card card-pad flex flex-col items-center justify-center gap-2 py-14 text-center">
      <div className="grid h-10 w-10 place-items-center rounded-full bg-white/[0.05] text-white/40">∅</div>
      <p className="font-medium">{title}</p>
      <p className="max-w-md text-sm text-white/45">{body}</p>
    </div>
  );
}

export function Stat({
  label, value, hint, accent = false,
}: { label: string; value: React.ReactNode; hint?: string; accent?: boolean }) {
  return (
    <div className="card card-pad">
      <p className="label">{label}</p>
      <p className={`mt-2 font-display text-2xl font-semibold tabular-nums ${accent ? "text-red-500" : ""}`}>
        {value}
      </p>
      {hint && <p className="mt-1 text-xs text-white/40">{hint}</p>}
    </div>
  );
}

export function Freshness({
  issuedAt,
  href,
  stale = false,
  observedAt = null,
}: {
  issuedAt: string | null;
  href?: string;
  stale?: boolean;
  observedAt?: string | null;
}) {
  if (!issuedAt) {
    return <span className="chip text-amber-300/80">No forecast published yet</span>;
  }
  if (stale) {
    const anchor = observedAt ? formatIST(observedAt, "Asia/Kolkata", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "an earlier date";
    return (
      <Link href={href ?? "/about"} className="chip border-amber-400/40 text-amber-300">
        <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
        Stale forecast · based on observations up to {anchor}
      </Link>
    );
  }
  const hours = (Date.now() - new Date(issuedAt).getTime()) / 36e5;
  const fresh = hours < 6;
  const label =
    hours < 0.75 ? "just now" : hours < 24 ? `${Math.round(hours)} h ago` : `${Math.round(hours / 24)} d ago`;
  const text = (
    <span className="chip">
      <span className={`h-1.5 w-1.5 rounded-full ${fresh ? "bg-emerald-400" : "bg-amber-400"}`} />
      Forecast updated {label}
    </span>
  );
  return href ? <Link href={href}>{text}</Link> : text;
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`animate-pulse rounded-xl bg-white/[0.05] ${className}`} />;
}
