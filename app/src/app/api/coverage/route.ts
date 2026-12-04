import { getCoverage, getLastJobRun } from "@/lib/queries";
import { fail, ok } from "@/lib/api";

export const revalidate = 600;

export async function GET() {
  try {
    const [coverage, lastRun] = await Promise.all([getCoverage(), getLastJobRun("refresh")]);
    return ok({ coverage, lastRun }, 600);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Failed to load coverage", 500);
  }
}
