import { getAreaRankings, getCities, resolveCity } from "@/lib/queries";
import { fail, ok } from "@/lib/api";

export const revalidate = 120;

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  try {
    const city = await resolveCity(searchParams.get("city"));
    const [cities, areas] = await Promise.all([getCities(), getAreaRankings(city, 20)]);
    return ok({
      city,
      areas,
      cities: [...cities].sort((a, b) => (b.current_aqi ?? -1) - (a.current_aqi ?? -1)),
    }, 120);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Failed to load rankings", 500);
  }
}
