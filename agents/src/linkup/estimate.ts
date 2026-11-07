import type { LinkupOp } from "./prices";

/** Pure cost estimate for the live eval. Dollars from the price table; the run and eval ceilings are enforced separately by the budget. */
export type Estimate = { searchUsd: number; typicalUsd: number; worstUsd: number };
type Prices = Record<LinkupOp, number>;

/** A query with a community is searched by the community source type only; the others are searched by every type. */
export function countSearches(queries: { community?: string }[], types: string[]): number {
  const other = types.filter((t) => t !== "community").length;
  const withCommunity = types.includes("community") ? 1 : 0;
  return queries.reduce((n, q) => n + (q.community ? withCommunity : other + withCommunity), 0);
}

/** Worst page: a standard fetch that comes back short or blocked, then the pro + JS retry. */
const worstFetch = (p: Prices): number => p.fetch_standard + p.fetch_pro_js;

export function estimateRun(i: { searches: number; typicalFetches: number; maxFetches: number; maxUsd: number; prices: Prices }): Estimate {
  const searchUsd = i.searches * i.prices.search_standard;
  const typicalFetch = (i.prices.fetch_standard_js + i.prices.fetch_pro_js) / 2; // between the JS-render and the pro+JS price
  return {
    searchUsd,
    typicalUsd: searchUsd + i.typicalFetches * typicalFetch,
    worstUsd: Math.min(i.maxUsd, searchUsd + i.maxFetches * worstFetch(i.prices)),
  };
}

/** One search and up to three pages (homepage, pricing, about) per company; worst case reads every page in pro + JS mode. */
export function estimateEnrichment(companies: number, prices: Prices): Estimate {
  const searchUsd = companies * prices.search_standard;
  return { searchUsd, typicalUsd: searchUsd + companies * 3 * prices.fetch_standard_js, worstUsd: searchUsd + companies * 3 * worstFetch(prices) };
}

export const sumEstimates = (parts: Estimate[]): Estimate => parts.reduce((a, p) => ({ searchUsd: a.searchUsd + p.searchUsd, typicalUsd: a.typicalUsd + p.typicalUsd, worstUsd: a.worstUsd + p.worstUsd }), { searchUsd: 0, typicalUsd: 0, worstUsd: 0 });

export function assertWithinCeiling(e: Estimate, ceilingUsd: number): void {
  if (e.worstUsd > ceilingUsd + 1e-9) throw new Error(`worst-case estimate $${e.worstUsd.toFixed(2)} is above the eval ceiling $${ceilingUsd.toFixed(2)}`);
}
