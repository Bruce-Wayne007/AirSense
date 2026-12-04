import { getAreas, getHistory, resolveCity } from "@/lib/queries";
import { fail, intParam, ok } from "@/lib/api";

export const revalidate = 600;

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  try {
    const city = await resolveCity(searchParams.get("city"));
    const areas = await getAreas(city);
    const area = areas.find((a) => a.area_id === intParam(searchParams.get("area"))) ?? areas[0];
    if (!area) return fail("No area found", 404);
    const days = Math.min(Math.max(intParam(searchParams.get("days"), 30) ?? 30, 1), 365);
    return ok({ city, area: area.name, days, series: await getHistory(area.area_id, days) }, 600);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Failed to load history", 500);
  }
}
