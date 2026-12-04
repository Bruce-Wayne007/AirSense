import { getAreas, getForecast, getProfiles, resolveCity } from "@/lib/queries";
import { fail, intParam, ok } from "@/lib/api";
import { categoryFor } from "@/lib/aqi";

export const revalidate = 120;

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  try {
    const city = await resolveCity(searchParams.get("city"));
    const profileId = searchParams.get("profile") ?? "runner";
    const profiles = await getProfiles();
    const profile = profiles.find((p) => p.profile_id === profileId);
    if (!profile) return fail(`Unknown profile. Try: ${profiles.map((p) => p.profile_id).join(", ")}`, 404);

    const areas = await getAreas(city);
    const area = areas.find((a) => a.area_id === intParam(searchParams.get("area"))) ?? areas[0];
    if (!area) return fail("No area found", 404);
    const bundle = await getForecast(area.area_id);
    const category = categoryFor(area.aqi);
    return ok({
      city, area: area.name, aqi: area.aqi, category,
      profile: profile.name,
      advice: profile.advice_text[category] ?? null,
      issuedAt: bundle?.issuedAt ?? null,
    }, 120);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Failed to load advice", 500);
  }
}
