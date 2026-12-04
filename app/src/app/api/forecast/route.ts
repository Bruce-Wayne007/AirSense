import { getAreas, getForecast, resolveCity } from "@/lib/queries";
import { fail, intParam, ok } from "@/lib/api";

export const revalidate = 60;

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  try {
    const city = await resolveCity(searchParams.get("city"));
    const areas = await getAreas(city);
    if (!areas.length) return fail("No areas for this city", 404);
    const requested = intParam(searchParams.get("area"));
    const area = areas.find((a) => a.area_id === requested) ?? areas[0];
    const bundle = await getForecast(area.area_id);
    if (!bundle) return fail("Area not found", 404);
    return ok({ city, ...bundle }, 60);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Failed to load forecast", 500);
  }
}
