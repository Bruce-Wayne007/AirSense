import { getCities } from "@/lib/queries";
import { fail, ok } from "@/lib/api";

export const revalidate = 120;

export async function GET() {
  try {
    return ok(await getCities(), 120);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Failed to load cities", 500);
  }
}
