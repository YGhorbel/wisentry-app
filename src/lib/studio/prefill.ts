export const MAX_PREFILL = 500;

/** Cleans the `?q=` value for the composer: plain text, trimmed, capped. Empty means ignore. */
export function cleanPrefill(raw: string | null | undefined): string {
  if (typeof raw !== "string") return "";
  return raw.trim().slice(0, MAX_PREFILL).trim();
}
