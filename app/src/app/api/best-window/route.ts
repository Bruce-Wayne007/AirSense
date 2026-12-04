import { getAreas, getForecast, resolveCity } from "@/lib/queries";
import { fail, intParam, ok } from "@/lib/api";
import { ACTIVITIES, bestWindow, type ActivityId } from "@/lib/aqi";

export const revalidate = 120;

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const activity = (searchParams.get("activity") ?? "run") as ActivityId;
  if (!ACTIVITIES.some((a) => a.id === activity)) {
    return fail(`activity must be one of: ${ACTIVITIES.map((a) => a.id).join(", ")}`);
  }
  try {
    const city = await resolveCity(searchParams.get("city"));
    const areas = await getAreas(city);
    const area = areas.find((a) => a.area_id === intParam(searchParams.get("area"))) ?? areas[0];
    if (!area) return fail("No area found", 404);
    const bundle = await getForecast(area.area_id);
    const window = bestWindow(bundle?.points ?? [], activity);
    if (!window) return fail("No forecast available for this area", 404);
    return ok({ city, area: area.name, activity, window }, 120);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Failed to compute window", 500);
  }
}
