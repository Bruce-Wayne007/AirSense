import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import { getReportStats, resolveCity } from "@/lib/queries";
import { fail, intParam, ok } from "@/lib/api";

export const dynamic = "force-dynamic";

const LIMIT_PER_HOUR = 5;

function ipHash(request: Request) {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    request.headers.get("x-real-ip") ??
    "unknown";
  const salt = process.env.REPORT_SALT ?? "airsense";
  return createHash("sha256").update(`${salt}:${ip}`).digest("hex").slice(0, 32);
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  try {
    const city = await resolveCity(searchParams.get("city"));
    return ok({ city, ...(await getReportStats(city)) }, 30);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Failed to load reports", 500);
  }
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail("Send a JSON body");
  }

  const { area_id, rating, note, band } = (body ?? {}) as {
    area_id?: unknown; rating?: unknown; note?: unknown; band?: unknown;
  };

  const areaId = intParam(area_id === undefined ? null : String(area_id));
  const score = intParam(rating === undefined ? null : String(rating));
  if (!areaId) return fail("area_id is required");
  if (!score || score < 1 || score > 5) return fail("rating must be an integer from 1 to 5");
  if (note !== undefined && note !== null) {
    if (typeof note !== "string") return fail("note must be text");
    if (note.length > 280) return fail("note must be 280 characters or fewer");
  }
  const allowedBands = ["Good", "Satisfactory", "Moderate", "Poor", "Very Poor", "Severe"];
  if (band !== undefined && band !== null && (typeof band !== "string" || !allowedBands.includes(band))) {
    return fail(`band must be one of ${allowedBands.join(", ")}`);
  }

  try {
    const sql = db();
    const [area] = await sql`SELECT area_id, city_id FROM areas WHERE area_id = ${areaId}`;
    if (!area) return fail("Unknown area", 404);

    const hash = ipHash(request);
    const [recent] = await sql`
      SELECT count(*)::int AS n FROM user_reports
      WHERE ip_hash = ${hash} AND created_at > now() - interval '1 hour'`;
    if (Number(recent.n) >= LIMIT_PER_HOUR) {
      return fail("Too many reports from this device. Please try again later.", 429);
    }

    const [row] = await sql`
      INSERT INTO user_reports (area_id, city_id, smell_visibility_rating, symptom_note, observed_aqi_band, ip_hash)
      VALUES (${areaId}, ${area.city_id}, ${score}, ${note ?? null}, ${band ?? null}, ${hash})
      RETURNING report_id, timestamp`;

    return ok({ report_id: Number(row.report_id), timestamp: new Date(row.timestamp).toISOString() }, 0);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Failed to save report", 500);
  }
}
