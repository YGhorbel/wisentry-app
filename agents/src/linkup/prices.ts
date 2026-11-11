/**
 * Linkup price table in US dollars per call. Checked against docs.linkup.so pricing on 2026-11-07; recheck before budgeting.
 * Search: flash/fast/standard $0.005 (searchResults), deep $0.05. Fetch: standard $0.001, standard+JS $0.005, pro $0.005, pro+JS $0.01.
 * Errors are not billed by Linkup, but we charge before the call, so our spend figure is an upper bound.
 */
export type LinkupOp = "search_standard" | "search_fast" | "search_deep" | "fetch_standard" | "fetch_standard_js" | "fetch_pro" | "fetch_pro_js";

export const DEFAULT_PRICES: Record<LinkupOp, number> = {
  search_standard: 0.005, search_fast: 0.005, search_deep: 0.05,
  fetch_standard: 0.001, fetch_standard_js: 0.005, fetch_pro: 0.005, fetch_pro_js: 0.01,
};

/** `LINKUP_PRICE_<OP>` (upper case, e.g. LINKUP_PRICE_FETCH_PRO_JS) overrides a default when it is a finite number >= 0. */
export function pricesFromEnv(env: Record<string, string | undefined> = process.env): Record<LinkupOp, number> {
  const out = { ...DEFAULT_PRICES };
  for (const op of Object.keys(out) as LinkupOp[]) {
    const raw = env[`LINKUP_PRICE_${op.toUpperCase()}`];
    const n = raw?.trim() ? Number(raw) : NaN;
    if (Number.isFinite(n) && n >= 0) out[op] = n;
  }
  return out;
}
