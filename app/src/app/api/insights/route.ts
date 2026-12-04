import { getInsights, resolveCity } from "@/lib/queries";
import { fail, ok } from "@/lib/api";

export const revalidate = 1800;

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  try {
    const city = await resolveCity(searchParams.get("city"));
    return ok({ city, ...(await getInsights(city)) }, 1800);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Failed to load insights", 500);
  }
}
