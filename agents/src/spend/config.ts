import type { SpendDeps } from "./project-budget";
import type { SpendStore } from "./store";

const num = (v: string | undefined): number | undefined => { const n = Number(v); return v?.trim() && Number.isFinite(n) && n >= 0 ? n : undefined; };

/** Monthly dollars: $5 per project and $50 across all projects unless the environment says otherwise (decided 2026-11-15). */
export function spendCapsFromEnv(env: Record<string, string | undefined> = process.env): SpendDeps["caps"] {
  for (const k of ["SPEND_MAX_USD_MONTH_PROJECT", "SPEND_MAX_USD_MONTH_TOTAL"]) if (env[k]?.trim() && num(env[k]) === undefined) console.warn(`${k} is not a number >= 0: default kept`);
  return { projectUsd: num(env.SPEND_MAX_USD_MONTH_PROJECT) ?? 5, totalUsd: num(env.SPEND_MAX_USD_MONTH_TOTAL) ?? 50 };
}

/** Dollars held in the monthly record for one call or run of a kind: the named variable if it is a number above 0, else the default. */
export const holdUsdFromEnv = (env: Record<string, string | undefined>, name: string, dflt: number): number => { const n = num(env[name]); return n !== undefined && n > 0 ? n : dflt; };

export const spendDepsFrom = (store: SpendStore, env: Record<string, string | undefined>, defaultModelId?: string): SpendDeps => ({ store, clock: () => new Date(), caps: spendCapsFromEnv(env), ...(defaultModelId ? { defaultModelId } : {}) });
