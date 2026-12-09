/** Cheap run quote (P07 minimum, 04-build-order.md section 4): checked before every model, embedding, page and paid call. Defaults are guesses. */
export type RunBudget = { maxModelCalls: number; maxInputTokens: number; maxOutputTokens: number; maxPages: number; maxPaidCalls: number; maxEmbedTexts: number; /** Dollar ceiling for paid source calls in one run. */ maxUsd: number };
export const DEFAULT_BUDGET: RunBudget = { maxModelCalls: 200, maxInputTokens: 300_000, maxOutputTokens: 120_000, maxPages: 100, maxPaidCalls: 150, maxEmbedTexts: 300, maxUsd: 0.5 };
export type Price = { inPerMTok: number; outPerMTok: number };
export type SpendKind = "model" | "page" | "paid" | "embed";
export type Estimate = { inputTokens?: number; outputTokens?: number; n?: number; /** dollars of a paid call */ usd?: number; /** the model that made the call, so the monthly layer can price it (P07) */ modelId?: string;
  /** A paid call to Linkup: counted by the Linkup day caps as well (#192 Q5). Set with linkupEstimate. */ vendor?: "linkup" };
export type Spent = { modelCalls: number; paidCalls: number; paidUsd: number; pages: number; embedTexts: number; inputTokens: number; outputTokens: number };

const EPS = 1e-9; // dollar sums of fractions of a cent must not fail a ceiling by float noise

/** `parent` is an outer ceiling (for example the eval's total): it is checked on every quote and charged on every spend. */
export function createBudget(caps: RunBudget, price?: Price, parent?: Budget): Budget {
  const s: Spent = { modelCalls: 0, paidCalls: 0, paidUsd: 0, pages: 0, embedTexts: 0, inputTokens: 0, outputTokens: 0 };
  return {
    caps,
    /** True when the call fits. Nothing is reserved: callers spend what they actually used. */
    quote(kind: SpendKind, est: Estimate): boolean {
      return own(kind, est) && (parent ? parent.quote(kind, est) : true);
    },
    spend(kind: SpendKind, actual: Estimate): void {
      ownSpend(kind, actual);
      parent?.spend(kind, actual);
    },
    spent: (): Spent => ({ ...s }),
    /** Model tokens at the model price (none for free hosted models) plus the dollars of paid source calls. Null when neither exists. */
    costUsd: (): number | null => (price || s.paidCalls > 0 ? (price ? (s.inputTokens / 1e6) * price.inPerMTok + (s.outputTokens / 1e6) * price.outPerMTok : 0) + s.paidUsd : null),
  };
  function own(kind: SpendKind, est: Estimate): boolean {
    switch (kind) {
      case "model": return s.modelCalls + 1 <= caps.maxModelCalls && s.inputTokens + (est.inputTokens ?? 0) <= caps.maxInputTokens && s.outputTokens + (est.outputTokens ?? 0) <= caps.maxOutputTokens;
      case "page": return s.pages + 1 <= caps.maxPages;
      case "paid": return s.paidCalls + 1 <= caps.maxPaidCalls && s.paidUsd + (est.usd ?? 0) <= caps.maxUsd + EPS;
      case "embed": return s.embedTexts + (est.n ?? 0) <= caps.maxEmbedTexts;
    }
  }
  function ownSpend(kind: SpendKind, actual: Estimate): void {
    if (kind === "model") { s.modelCalls++; s.inputTokens += actual.inputTokens ?? 0; s.outputTokens += actual.outputTokens ?? 0; }
    else if (kind === "page") s.pages++;
    else if (kind === "paid") { s.paidCalls++; s.paidUsd += actual.usd ?? 0; }
    else s.embedTexts += actual.n ?? 0;
  }
}
export type Budget = {
  caps: RunBudget;
  quote(kind: SpendKind, est: Estimate): boolean;
  spend(kind: SpendKind, actual: Estimate): void;
  spent(): Spent;
  costUsd(): number | null;
};

const num = (v: string | undefined): number | undefined => { const n = Number(v); return v?.trim() && Number.isFinite(n) && n >= 0 ? n : undefined; };
export function budgetFromEnv(env: Record<string, string | undefined> = process.env): { budget: RunBudget; price?: Price } {
  const b = { ...DEFAULT_BUDGET };
  const map: [keyof RunBudget, string][] = [["maxModelCalls", "LISTENER_MAX_MODEL_CALLS"], ["maxInputTokens", "LISTENER_MAX_INPUT_TOKENS"], ["maxOutputTokens", "LISTENER_MAX_OUTPUT_TOKENS"], ["maxPages", "LISTENER_MAX_PAGES"], ["maxPaidCalls", "LISTENER_MAX_PAID_CALLS"], ["maxEmbedTexts", "LISTENER_MAX_EMBED_TEXTS"], ["maxUsd", "LISTENER_MAX_USD"]];
  for (const [k, e] of map) {
    const v = num(env[e]);
    if (v === undefined && env[e]?.trim()) console.warn(`${e} is not a number >= 0: default kept`); // names only; a mistyped ceiling must not pass silently
    b[k] = v ?? b[k];
  }
  const pin = num(env.LISTENER_PRICE_IN_PER_MTOK), pout = num(env.LISTENER_PRICE_OUT_PER_MTOK);
  return { budget: b, price: pin !== undefined && pout !== undefined ? { inPerMTok: pin, outPerMTok: pout } : undefined };
}
