import type { Price, RunBudget } from "../listener/budget";
import { insightModel } from "../models";
import { insightPriceDefault } from "./price-defaults";
import type { InsightMode } from "./schema";

/**
 * Per-mode caps and the cost quote shown before a run (P07 minimum, 04-build-order.md section 5). All numbers are guesses until measured;
 * they are recorded in each run's `quote`. Numbers only, never text.
 */
export type ModeCaps = { itemCap: number; maxClusters: number; budget: RunBudget };
const base = { maxPages: 0, maxPaidCalls: 0, maxEmbedTexts: 300, maxUsd: 0 };
export const MODE_CAPS: Record<InsightMode, ModeCaps> = {
  segments: { itemCap: 120, maxClusters: 8, budget: { ...base, maxModelCalls: 40, maxInputTokens: 120_000, maxOutputTokens: 40_000 } },
  objections: { itemCap: 80, maxClusters: 8, budget: { ...base, maxModelCalls: 40, maxInputTokens: 100_000, maxOutputTokens: 40_000 } },
  explore: { itemCap: 150, maxClusters: 0, budget: { ...base, maxModelCalls: 30, maxInputTokens: 120_000, maxOutputTokens: 30_000 } },
};

const num = (v: string | undefined): number | undefined => { const n = Number(v); return v?.trim() && Number.isFinite(n) && n >= 0 ? n : undefined; };

/** `INSIGHT_MAX_*` override every mode at once; a missing or bad value keeps the default. */
export function capsFromEnv(env: Record<string, string | undefined> = process.env): { caps: (mode: InsightMode) => ModeCaps; price?: Price } {
  const caps = (mode: InsightMode): ModeCaps => {
    const c = MODE_CAPS[mode];
    return {
      itemCap: num(env.INSIGHT_MAX_ITEMS) ?? c.itemCap,
      maxClusters: num(env.INSIGHT_MAX_CLUSTERS) ?? c.maxClusters,
      budget: {
        ...c.budget,
        maxModelCalls: num(env.INSIGHT_MAX_MODEL_CALLS) ?? c.budget.maxModelCalls,
        maxInputTokens: num(env.INSIGHT_MAX_INPUT_TOKENS) ?? c.budget.maxInputTokens,
        maxOutputTokens: num(env.INSIGHT_MAX_OUTPUT_TOKENS) ?? c.budget.maxOutputTokens,
        maxEmbedTexts: num(env.INSIGHT_MAX_EMBED_TEXTS) ?? c.budget.maxEmbedTexts,
      },
    };
  };
  // INSIGHT_PRICE_* (both set) override the writer model's default price (price-defaults.ts); a model with no default keeps no price.
  const pin = num(env.INSIGHT_PRICE_IN_PER_MTOK), pout = num(env.INSIGHT_PRICE_OUT_PER_MTOK);
  return { caps, price: pin !== undefined && pout !== undefined ? { inPerMTok: pin, outPerMTok: pout } : insightPriceDefault(insightModel(env)) };
}

export type InsightQuote = {
  mode: InsightMode; candidates: number; itemCap: number;
  estModelCalls: number; estInputTokens: number; estOutputTokens: number; estEmbedTexts: number; costUsd: number | null;
  maxModelCalls: number; maxInputTokens: number; maxOutputTokens: number;
};

const MAX_CLAIMS = 12;
/** A rough upper estimate from the candidate count, never above the run's own caps (the caps are what actually stops a run). */
export function quoteInsightRun(mode: InsightMode, caps: ModeCaps, candidates: number, embedderOn: boolean, price?: Price): InsightQuote {
  const items = Math.min(candidates, caps.itemCap);
  const clusters = mode === "explore" ? 0 : Math.min(caps.maxClusters, Math.floor(items / 3));
  const explore = mode === "explore";
  const calls = explore ? 4 + MAX_CLAIMS : 2 * clusters + 1 + MAX_CLAIMS;
  const input = explore ? 4 * 3500 + MAX_CLAIMS * 600 : clusters * (900 + 1500) + (items * 70 + 1500) + MAX_CLAIMS * 600;
  const output = explore ? 4 * 600 + MAX_CLAIMS * 150 : clusters * (150 + 250) + 1500 + MAX_CLAIMS * 150;
  const b = caps.budget;
  const estIn = Math.min(input, b.maxInputTokens), estOut = Math.min(output, b.maxOutputTokens);
  return {
    mode, candidates: items, itemCap: caps.itemCap,
    estModelCalls: Math.min(calls, b.maxModelCalls), estInputTokens: estIn, estOutputTokens: estOut,
    estEmbedTexts: embedderOn ? Math.min(items + 1, b.maxEmbedTexts) : 0,
    costUsd: price ? (estIn / 1e6) * price.inPerMTok + (estOut / 1e6) * price.outPerMTok : null,
    maxModelCalls: b.maxModelCalls, maxInputTokens: b.maxInputTokens, maxOutputTokens: b.maxOutputTokens,
  };
}
