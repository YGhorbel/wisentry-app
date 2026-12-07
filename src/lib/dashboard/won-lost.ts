/**
 * Won and lost per tracked question (#177, first feature). Client-safe: types, the pure builder from the agents reply
 * (GET /visibility/won-lost), the sample rows and the "what changed" list Studio's visibility and share panels carry. No model.
 * Every row is an API answer (shown "via the API"). Gemini is never shown: the provider terms block it before launch.
 */
import { MODELS, PROMPTS, type ModelFilter, type ModelId } from "./data";

export type WonLostOutcome = "won" | "lost" | "none";
export type WonLostBrandChange = "started" | "stopped" | "same" | "first";
export type WonLostCitation = { url: string; title: string; domain: string };
export type WonLostRowView = {
  promptId: string; prompt: string; model: ModelId; outcome: WonLostOutcome; brandChange: WonLostBrandChange;
  competitorsNamed: string[]; competitorsStarted: string[]; competitorsStopped: string[];
  evidence: { answerId: string; when: string; surface: "api"; snippet: string; citations: WonLostCitation[] };
  previousWhen: string | null;
};
export type WonLostTotals = { questions: number; won: number; lost: number; none: number; brandStarted: number; brandStopped: number };
export type WonLostView = { rows: WonLostRowView[]; totals: WonLostTotals };

/** The reply shape the builder needs; the zod schema in src/server/dashboard/visibility-schema.ts parses to it. */
export type WonLostReplyLike = {
  rows: {
    promptId: string; promptText: string; engineId: string; outcome: WonLostOutcome; brandNamed: boolean; brandChange: WonLostBrandChange;
    competitorsNamed: string[]; competitorsStarted: string[]; competitorsStopped: string[];
    evidence: { answerId: string; askedAt: string; surface: "api"; snippet: string; citations: WonLostCitation[] };
    previous: { answerId: string; askedAt: string } | null;
  }[];
  totals: WonLostTotals;
};

/** Engines never shown here, whatever the server sends. gemini-ungrounded is a filler test engine with no web search. */
export const WON_LOST_BLOCKED_MODELS: readonly string[] = ["gemini", "gemini-ungrounded"];
const KNOWN = new Set<string>(MODELS.map((m) => m.id));
export const isWonLostModel = (id: string): id is ModelId => KNOWN.has(id) && !WON_LOST_BLOCKED_MODELS.includes(id);

export const ZERO_TOTALS: WonLostTotals = { questions: 0, won: 0, lost: 0, none: 0, brandStarted: 0, brandStopped: 0 };

export function totalsOf(rows: { outcome: WonLostOutcome; brandChange: WonLostBrandChange }[]): WonLostTotals {
  return {
    questions: rows.length,
    won: rows.filter((r) => r.outcome === "won").length,
    lost: rows.filter((r) => r.outcome === "lost").length,
    none: rows.filter((r) => r.outcome === "none").length,
    brandStarted: rows.filter((r) => r.brandChange === "started").length,
    brandStopped: rows.filter((r) => r.brandChange === "stopped").length,
  };
}

const minus = (a: WonLostTotals, b: WonLostTotals): WonLostTotals =>
  Object.fromEntries(Object.entries(a).map(([k, v]) => [k, Math.max(0, v - b[k as keyof WonLostTotals])])) as WonLostTotals;

/**
 * The view from the agents reply. Rows on Gemini, unknown engines or outside the model filter are dropped and taken out of the
 * server's totals (the server counts all questions, the rows are capped), so the numbers never include what is not shown.
 */
export function buildWonLost(reply: WonLostReplyLike, model: ModelFilter): WonLostView {
  if (model !== "all" && !isWonLostModel(model)) return { rows: [], totals: { ...ZERO_TOTALS } };
  const keep = (id: string) => isWonLostModel(id) && (model === "all" || id === model);
  const kept = reply.rows.filter((r) => keep(r.engineId));
  const dropped = reply.rows.filter((r) => !keep(r.engineId));
  return {
    rows: kept.map((r) => ({
      promptId: r.promptId, prompt: r.promptText, model: r.engineId as ModelId, outcome: r.outcome, brandChange: r.brandChange,
      competitorsNamed: r.competitorsNamed, competitorsStarted: r.competitorsStarted, competitorsStopped: r.competitorsStopped,
      evidence: { answerId: r.evidence.answerId, when: r.evidence.askedAt, surface: "api", snippet: r.evidence.snippet, citations: r.evidence.citations },
      previousWhen: r.previous?.askedAt ?? null,
    })),
    totals: minus(reply.totals, totalsOf(dropped)),
  };
}

/** One "what changed" entry for Studio: the brand or a competitor started or stopped being named on one question. */
export type WonLostChange = {
  prompt: string; model: string; outcome: WonLostOutcome; brand: "started" | "stopped" | null;
  competitorsStarted: string[]; competitorsStopped: string[]; when: string; answerId: string; surface: "api";
};
export const WON_LOST_CHANGES_MAX = 6;

export function wonLostChanges(view: WonLostView | undefined, max = WON_LOST_CHANGES_MAX): WonLostChange[] {
  if (!view) return [];
  return view.rows
    .filter((r) => r.brandChange === "started" || r.brandChange === "stopped" || r.competitorsStarted.length > 0 || r.competitorsStopped.length > 0)
    .sort((a, b) => b.evidence.when.localeCompare(a.evidence.when) || a.promptId.localeCompare(b.promptId))
    .slice(0, max)
    .map((r) => ({
      prompt: r.prompt, model: r.model, outcome: r.outcome, brand: r.brandChange === "started" || r.brandChange === "stopped" ? r.brandChange : null,
      competitorsStarted: r.competitorsStarted, competitorsStopped: r.competitorsStopped, when: r.evidence.when, answerId: r.evidence.answerId, surface: "api",
    }));
}

/** Sample rows: illustrative only, on the sample brand and its sample competitors; citation links go to reserved .example sites. */
const p = (i: number) => PROMPTS[i];
const sampleRow = (i: number, model: ModelId, o: Omit<WonLostRowView, "promptId" | "prompt" | "model" | "evidence" | "previousWhen"> & { when: string; previousWhen: string | null; snippet: string; citations: WonLostCitation[] }): WonLostRowView => ({
  promptId: p(i).id, prompt: p(i).text, model, outcome: o.outcome, brandChange: o.brandChange,
  competitorsNamed: o.competitorsNamed, competitorsStarted: o.competitorsStarted, competitorsStopped: o.competitorsStopped,
  evidence: { answerId: `sample_${p(i).id}_${model}`, when: o.when, surface: "api", snippet: o.snippet, citations: o.citations },
  previousWhen: o.previousWhen,
});
const SAMPLE_ROWS: WonLostRowView[] = [
  sampleRow(0, "chatgpt", { outcome: "lost", brandChange: "stopped", competitorsNamed: ["Fieldnote", "Halo"], competitorsStarted: ["Fieldnote"], competitorsStopped: [], when: "2026-11-09T07:00:00.000Z", previousWhen: "2026-11-02T07:00:00.000Z", snippet: "[SAMPLE] For sensitive skin, Halo and Fieldnote are the usual picks...", citations: [{ url: "https://halo.example/vitamin-c", title: "Halo vitamin C", domain: "halo.example" }] }),
  sampleRow(5, "claude", { outcome: "won", brandChange: "started", competitorsNamed: [], competitorsStarted: [], competitorsStopped: [], when: "2026-11-09T07:05:00.000Z", previousWhen: "2026-11-02T07:05:00.000Z", snippet: "[SAMPLE] Lumen states that it does not test on animals...", citations: [{ url: "https://lumen.example/about", title: "About Lumen", domain: "lumen.example" }] }),
  sampleRow(1, "perplexity", { outcome: "won", brandChange: "same", competitorsNamed: ["Halo"], competitorsStarted: [], competitorsStopped: [], when: "2026-11-08T07:00:00.000Z", previousWhen: "2026-11-01T07:00:00.000Z", snippet: "[SAMPLE] Lumen is gentler; Halo is stronger but can sting...", citations: [{ url: "https://lumen.example/serum", title: "Lumen serum", domain: "lumen.example" }, { url: "https://halo.example/serum", title: "Halo serum", domain: "halo.example" }] }),
  sampleRow(9, "chatgpt", { outcome: "lost", brandChange: "same", competitorsNamed: ["Kindred"], competitorsStarted: ["Kindred"], competitorsStopped: ["Fieldnote"], when: "2026-11-08T07:10:00.000Z", previousWhen: "2026-11-01T07:10:00.000Z", snippet: "[SAMPLE] Alternatives to Halo include Kindred...", citations: [] }),
  sampleRow(2, "claude", { outcome: "none", brandChange: "first", competitorsNamed: [], competitorsStarted: [], competitorsStopped: [], when: "2026-11-07T07:00:00.000Z", previousWhen: null, snippet: "[SAMPLE] Start with a low-strength retinol twice a week...", citations: [] }),
];

export function sampleWonLost(model: ModelFilter): WonLostView {
  const rows = SAMPLE_ROWS.filter((r) => isWonLostModel(r.model) && (model === "all" || r.model === model));
  return { rows, totals: totalsOf(rows) };
}
