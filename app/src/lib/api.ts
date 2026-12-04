import { NextResponse } from "next/server";

export function ok<T>(data: T, seconds = 60) {
  return NextResponse.json(
    { ok: true, data },
    {
      headers: {
        "Cache-Control": `public, s-maxage=${seconds}, stale-while-revalidate=${seconds * 3}`,
      },
    },
  );
}

export function fail(message: string, status = 400) {
  return NextResponse.json(
    { ok: false, error: message },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

export function intParam(value: string | null, fallback?: number): number | null {
  if (value === null || value === "") return fallback ?? null;
  const n = Number(value);
  return Number.isInteger(n) ? n : null;
}
