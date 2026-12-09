import type { SpendDeps } from "./project-budget";
import type { SpendStore } from "./store";

const num = (v: string | undefined): number | undefined => { const n = Number(v); return v?.trim() && Number.isFinite(n) && n >= 0 ? n : undefined; };
const CAP_VARS = ["SPEND_MAX_USD_MONTH_PROJECT", "SPEND_MAX_USD_MONTH_TOTAL", "SPEND_MAX_USD_DAY_PROJECT", "SPEND_MAX_USD_DAY_TOTAL"] as const;
const LINKUP_CAP_VARS = ["LINKUP_MAX_USD_DAY_PROJECT", "LINKUP_MAX_USD_DAY_TOTAL"] as const;
const warnBad = (env: Record<string, string | undefined>, names: readonly string[]): void => {
  for (const k of names) if (env[k]?.trim() && num(env[k]) === undefined) console.warn(`${k} is not a number >= 0: default kept`);
};

/**
 * Monthly dollars: $5 per project and $50 across all projects (decided 2026-11-15). Daily dollars on the UTC day: $1 per project and
 * $10 across all projects (H20, ADR #158 D3). Each one unless the environment says otherwise; a bad value keeps the default with a warning
 * that names the variable, never its value.
 */
export function spendCapsFromEnv(env: Record<string, string | undefined> = process.env): Required<SpendDeps["caps"]> {
  warnBad(env, CAP_VARS);
  return {
    projectUsd: num(env.SPEND_MAX_USD_MONTH_PROJECT) ?? 5, totalUsd: num(env.SPEND_MAX_USD_MONTH_TOTAL) ?? 50,
    dayProjectUsd: num(env.SPEND_MAX_USD_DAY_PROJECT) ?? 1, dayTotalUsd: num(env.SPEND_MAX_USD_DAY_TOTAL) ?? 10,
  };
}

/**
 * Linkup dollars on the UTC day: $1 per project and $10 across all projects (founder decision 2026-11-19, #192 Q5). They count Linkup
 * spend only, on top of the shared day caps, and a day raise or a project override never lifts them. A bad value keeps the default.
 */
export function linkupCapsFromEnv(env: Record<string, string | undefined> = process.env): NonNullable<SpendDeps["linkupCaps"]> {
  warnBad(env, LINKUP_CAP_VARS);
  return { dayProjectUsd: num(env.LINKUP_MAX_USD_DAY_PROJECT) ?? 1, dayTotalUsd: num(env.LINKUP_MAX_USD_DAY_TOTAL) ?? 10 };
}

/** Dollars held in the monthly record for one call or run of a kind: the named variable if it is a number above 0, else the default. */
export const holdUsdFromEnv = (env: Record<string, string | undefined>, name: string, dflt: number): number => { const n = num(env[name]); return n !== undefined && n > 0 ? n : dflt; };

/** Production spend deps. With an inbox, a run refused by a cap opens the cap item (raise or wait) there (H21). */
export const spendDepsFrom = (store: SpendStore, env: Record<string, string | undefined>, defaultModelId?: string, inbox?: SpendDeps["inbox"]): SpendDeps =>
  ({ store, clock: () => new Date(), caps: spendCapsFromEnv(env), linkupCaps: linkupCapsFromEnv(env), ...(defaultModelId ? { defaultModelId } : {}), ...(inbox ? { inbox } : {}) });
