import type { RangeDays } from "@/lib/dashboard/data";

export type PageSearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Reads `?range=` for a dashboard page: 7 or 90, anything else (missing, junk, repeated) is 30. */
export async function readRange(searchParams?: PageSearchParams): Promise<RangeDays> {
  const raw = Number((await searchParams)?.range);
  return raw === 7 || raw === 90 ? raw : 30;
}
