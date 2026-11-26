import type { SpendDeps } from "./project-budget";
import type { SpendStore } from "./store";

const num = (v: string | undefined): number | undefined => { const n = Number(v); return v?.trim() && Number.isFinite(n) && n >= 0 ? n : undefined; };
const CAP_VARS = ["SPEND_MAX_USD_MONTH_PROJECT", "SPEND_MAX_USD_MONTH_TOTAL", "SPEND_MAX_USD_DAY_PROJECT", "SPEND_MAX_USD_DAY_TOTAL"] as const;

/**
 * Monthly dollars: $5 per project and $50 across all projects (decided 2026-11-15). Daily dollars on the UTC day: $1 per project and
 * $10 across all projects (H20, ADR #158 D3). Each one unless the environment says otherwise; a bad value keeps the default with a warning
 * that names the variable, never its value.
 */
export function spendCapsFromEnv(env: Record<string, string | undefined> = process.env): Required<SpendDeps["caps"]> {
  for (const k of CAP_VARS) if (env[k]?.trim() && num(env[k]) === undefined) console.warn(`${k} is not a number >= 0: default kept`);
  return {
    projectUsd: num(env.SPEND_MAX_USD_MONTH_PROJECT) ?? 5, totalUsd: num(env.SPEND_MAX_USD_MONTH_TOTAL) ?? 50,
    dayProjectUsd: num(env.SPEND_MAX_USD_DAY_PROJECT) ?? 1, dayTotalUsd: num(env.SPEND_MAX_USD_DAY_TOTAL) ?? 10,
  };
}

/** Dollars held in the monthly record for one call or run of a kind: the named variable if it is a number above 0, else the default. */
export const holdUsdFromEnv = (env: Record<string, string | undefined>, name: string, dflt: number): number => { const n = num(env[name]); return n !== undefined && n > 0 ? n : dflt; };

/** Production spend deps. With an inbox, a run refused by a cap opens the cap item (raise or wait) there (H21). */
export const spendDepsFrom = (store: SpendStore, env: Record<string, string | undefined>, defaultModelId?: string, inbox?: SpendDeps["inbox"]): SpendDeps =>
  ({ store, clock: () => new Date(), caps: spendCapsFromEnv(env), ...(defaultModelId ? { defaultModelId } : {}), ...(inbox ? { inbox } : {}) });
