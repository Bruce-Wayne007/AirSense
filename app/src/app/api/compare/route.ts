import { getForecast } from "@/lib/queries";
import { fail, intParam, ok } from "@/lib/api";

export const revalidate = 120;

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const left = intParam(searchParams.get("left"));
  const right = intParam(searchParams.get("right"));
  if (!left || !right) return fail("Pass ?left=<area_id>&right=<area_id>");
  try {
    const [a, b] = await Promise.all([getForecast(left), getForecast(right)]);
    if (!a || !b) return fail("One of the areas does not exist", 404);
    return ok({ left: a, right: b }, 120);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Failed to compare", 500);
  }
}
