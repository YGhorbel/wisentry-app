import { RequestContext } from "@mastra/core/request-context";
import { EMBED_DIM } from "../../src/models";
import { FAKE_SPACE, withSpace, type Embedder } from "../../src/ledger/embed";
import { LEDGER_PROJECT_KEY } from "../../src/ledger/guard";
import { newSourceId, type EvidenceRecord, type Kind } from "../../src/ledger/schema";
import type { LedgerStore } from "../../src/ledger/store";
import { RUN_METER_KEY, newMeter } from "../../src/insights/budget-guard";
import { createBudget, DEFAULT_BUDGET, type Budget } from "../../src/listener/budget";
import { mockModel } from "./mock-model";

const STOP = new Set(["with", "every", "that", "this", "from", "have", "your", "they", "them", "what", "when", "just", "about", "because", "still", "keeps", "been", "were", "does", "will", "into", "than", "then", "there", "their", "also", "only", "much", "even", "again", "never", "always", "could", "would", "should", "where", "which", "while", "after", "before", "anyone", "everything", "something"]);
/** Hashed word counts into EMBED_DIM slots: texts that share words are close under cosine. Deterministic, no network. */
export function bagOfWordsEmbedder(): Embedder & { calls: Array<{ texts: string[]; purpose: string }> } {
  const calls: Array<{ texts: string[]; purpose: string }> = [];
  const fn = (async (texts: string[], purpose: "document" | "query") => {
    calls.push({ texts, purpose });
    return texts.map((t) => {
      const v = new Array<number>(EMBED_DIM).fill(0);
      for (const w of t.toLowerCase().normalize("NFKC").match(/\p{L}+/gu) ?? []) {
        if (w.length <= 3 || STOP.has(w)) continue; // content words only, so overlap means shared topic
        let h = 2166136261;
        for (const ch of w) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
        v[(h >>> 0) % EMBED_DIM] += 1;
      }
      return v;
    });
  }) as Embedder & { calls: Array<{ texts: string[]; purpose: string }> };
  fn.calls = calls;
  return withSpace(fn, FAKE_SPACE);
}

export type SeedItem = { text: string; language?: string; publishedAt?: string; kind?: Kind; threadKey?: string; confidence?: number };
/** One source per item (the quote is the whole text), one evidence row each. Returns the records in input order. */
export async function seedLedger(ledger: LedgerStore, projectId: string, items: SeedItem[]): Promise<EvidenceRecord[]> {
  const out: EvidenceRecord[] = [];
  for (const [i, it] of items.entries()) {
    const s = await ledger.addSource({
      id: newSourceId(), projectId, url: `https://example.com/t/${projectId}/${i}`, sourceType: "fixture", fetchedAt: "2026-11-01T00:00:00Z",
      publishedAt: it.publishedAt, language: it.language ?? "en", text: it.text, textHash: `h-${projectId}-${i}-${it.text.length}`, threadKey: it.threadKey ?? `${projectId}-t${i}`,
    });
    out.push(await ledger.addEvidence({ projectId, sourceId: s.id, quote: it.text, kind: it.kind ?? "observed", confidence: it.confidence ?? 0.8, language: it.language ?? "en", publishedAt: it.publishedAt }));
  }
  return out;
}

export const ctxFor = (projectId?: string, budget: Budget | false = createBudget({ ...DEFAULT_BUDGET })): { requestContext: RequestContext } => {
  const rc = new RequestContext();
  if (projectId !== undefined) rc.set(LEDGER_PROJECT_KEY, projectId);
  if (budget) rc.set(RUN_METER_KEY, newMeter(budget));
  return { requestContext: rc };
};

/** Plain text of every message in a model call (system and user), so tests can look inside the prompt. */
export function promptText(prompt: unknown): string {
  if (!Array.isArray(prompt)) return String(prompt ?? "");
  return prompt.map((m: { content?: unknown }) => (typeof m.content === "string" ? m.content : Array.isArray(m.content) ? m.content.map((p: { text?: string }) => p.text ?? "").join("") : "")).join("\n");
}

/** A model that reads the prompt it was given and answers with `fn(promptText)`. The mock records the call options before it replies. */
export function scriptedModel(fn: (prompt: string, call: number) => string) {
  const prompts: string[] = [];
  const m = mockModel(() => {
    const t = promptText((m.state.lastOptions as { prompt?: unknown } | undefined)?.prompt);
    prompts.push(t);
    return fn(t, prompts.length);
  });
  return { ...m, prompts };
}

export const idsIn = (prompt: string): string[] => [...new Set(prompt.match(/ev_[a-z0-9]{20}/g) ?? [])];

export const rid = (): string => Math.random().toString(36).slice(2, 10);

import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import type { Judge } from "../../src/ledger/judge";

export type Turn = { text: string | (() => string) } | { tool: string; input: unknown };
/** A model that plays a fixed list of turns, one per call: either text or a tool call. Counts calls. */
export function turnsModel(turns: Turn[]) {
  const state = { calls: 0 };
  const usage = { inputTokens: { total: 40 }, outputTokens: { total: 20 } };
  const next = () => turns[Math.min(state.calls++, turns.length - 1)];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const parts = (t: Turn): { content: any[]; finish: { unified: string; raw: string } } => ("text" in t
    ? { content: [{ type: "text", text: typeof t.text === "function" ? t.text() : t.text }], finish: { unified: "stop", raw: "stop" } }
    : { content: [{ type: "tool-call", toolCallId: `call_${state.calls}`, toolName: t.tool, input: JSON.stringify(t.input) }], finish: { unified: "tool-calls", raw: "tool_calls" } });
  const model = new MockLanguageModelV4({
    doGenerate: async () => { const p = parts(next()); return { content: p.content, finishReason: p.finish, usage, warnings: [] }; },
    doStream: async () => {
      const p = parts(next());
      const chunks = p.content.flatMap((c) => c.type === "text"
        ? [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: c.text }, { type: "text-end", id: "t" }]
        : [c]);
      return { stream: simulateReadableStream({ chunks: [...chunks, { type: "finish", finishReason: p.finish, usage }] }) };
    },
  } as never);
  return { model: model as never, state };
}

export type JudgeScript = "supported" | "partial" | "unsupported" | "unavailable";
export function scriptedJudge(f: (claimText: string) => JudgeScript = () => "supported"): Judge & { calls: number } {
  const fn = (async (claim: { text: string }) => {
    fn.calls++;
    const v = f(claim.text);
    if (v === "unavailable") return { kind: "unverified", cause: "error" } as const;
    return { kind: "verdict", verdict: v, reason: "scripted", model: "judge/test", usage: { inputTokens: 50, outputTokens: 20 } } as const;
  }) as unknown as Judge & { calls: number };
  fn.calls = 0;
  return fn;
}
