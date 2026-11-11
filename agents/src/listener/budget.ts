/** Cheap run quote (P07 minimum, 04-build-order.md section 4): checked before every model, embedding, page and paid call. Defaults are guesses. */
export type RunBudget = { maxModelCalls: number; maxInputTokens: number; maxOutputTokens: number; maxPages: number; maxPaidCalls: number; maxEmbedTexts: number };
export const DEFAULT_BUDGET: RunBudget = { maxModelCalls: 200, maxInputTokens: 300_000, maxOutputTokens: 120_000, maxPages: 100, maxPaidCalls: 0, maxEmbedTexts: 300 };
export type Price = { inPerMTok: number; outPerMTok: number };
export type SpendKind = "model" | "page" | "paid" | "embed";
export type Estimate = { inputTokens?: number; outputTokens?: number; n?: number };
export type Spent = { modelCalls: number; paidCalls: number; pages: number; embedTexts: number; inputTokens: number; outputTokens: number };

export function createBudget(caps: RunBudget, price?: Price) {
  const s: Spent = { modelCalls: 0, paidCalls: 0, pages: 0, embedTexts: 0, inputTokens: 0, outputTokens: 0 };
  return {
    caps,
    /** True when the call fits. Nothing is reserved: callers spend what they actually used. */
    quote(kind: SpendKind, est: Estimate): boolean {
      switch (kind) {
        case "model": return s.modelCalls + 1 <= caps.maxModelCalls && s.inputTokens + (est.inputTokens ?? 0) <= caps.maxInputTokens && s.outputTokens + (est.outputTokens ?? 0) <= caps.maxOutputTokens;
        case "page": return s.pages + 1 <= caps.maxPages;
        case "paid": return s.paidCalls + 1 <= caps.maxPaidCalls;
        case "embed": return s.embedTexts + (est.n ?? 0) <= caps.maxEmbedTexts;
      }
    },
    spend(kind: SpendKind, actual: Estimate): void {
      if (kind === "model") { s.modelCalls++; s.inputTokens += actual.inputTokens ?? 0; s.outputTokens += actual.outputTokens ?? 0; }
      else if (kind === "page") s.pages++;
      else if (kind === "paid") s.paidCalls++;
      else s.embedTexts += actual.n ?? 0;
    },
    spent: (): Spent => ({ ...s }),
    /** Free hosted models report no dollar price: null, tokens still recorded. */
    costUsd: (): number | null => (price ? (s.inputTokens / 1e6) * price.inPerMTok + (s.outputTokens / 1e6) * price.outPerMTok : null),
  };
}
export type Budget = ReturnType<typeof createBudget>;

const num = (v: string | undefined): number | undefined => { const n = Number(v); return v?.trim() && Number.isFinite(n) && n >= 0 ? n : undefined; };
export function budgetFromEnv(env: Record<string, string | undefined> = process.env): { budget: RunBudget; price?: Price } {
  const b = { ...DEFAULT_BUDGET };
  const map: [keyof RunBudget, string][] = [["maxModelCalls", "LISTENER_MAX_MODEL_CALLS"], ["maxInputTokens", "LISTENER_MAX_INPUT_TOKENS"], ["maxOutputTokens", "LISTENER_MAX_OUTPUT_TOKENS"], ["maxPages", "LISTENER_MAX_PAGES"], ["maxPaidCalls", "LISTENER_MAX_PAID_CALLS"], ["maxEmbedTexts", "LISTENER_MAX_EMBED_TEXTS"]];
  for (const [k, e] of map) b[k] = num(env[e]) ?? b[k];
  const pin = num(env.LISTENER_PRICE_IN_PER_MTOK), pout = num(env.LISTENER_PRICE_OUT_PER_MTOK);
  return { budget: b, price: pin !== undefined && pout !== undefined ? { inPerMTok: pin, outPerMTok: pout } : undefined };
}
