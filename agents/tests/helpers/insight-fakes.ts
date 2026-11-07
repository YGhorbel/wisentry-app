import { RequestContext } from "@mastra/core/request-context";
import { EMBED_DIM } from "../../src/models";
import type { Embedder } from "../../src/ledger/embed";
import { LEDGER_PROJECT_KEY } from "../../src/ledger/guard";
import { newSourceId, type EvidenceRecord, type Kind } from "../../src/ledger/schema";
import type { LedgerStore } from "../../src/ledger/store";
import { mockModel } from "./mock-model";

/** Hashed word counts into EMBED_DIM slots: texts that share words are close under cosine. Deterministic, no network. */
export function bagOfWordsEmbedder(): Embedder & { calls: Array<{ texts: string[]; purpose: string }> } {
  const calls: Array<{ texts: string[]; purpose: string }> = [];
  const fn = (async (texts: string[], purpose: "document" | "query") => {
    calls.push({ texts, purpose });
    return texts.map((t) => {
      const v = new Array<number>(EMBED_DIM).fill(0);
      for (const w of t.toLowerCase().normalize("NFKC").match(/\p{L}+/gu) ?? []) {
        let h = 2166136261;
        for (const ch of w) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
        v[(h >>> 0) % EMBED_DIM] += 1;
      }
      return v;
    });
  }) as Embedder & { calls: Array<{ texts: string[]; purpose: string }> };
  fn.calls = calls;
  return fn;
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

export const ctxFor = (projectId?: string): { requestContext: RequestContext } => {
  const rc = new RequestContext();
  if (projectId !== undefined) rc.set(LEDGER_PROJECT_KEY, projectId);
  return { requestContext: rc };
};

/** A model that reads the prompt it was given and answers with `fn(prompt)`. */
export function scriptedModel(fn: (prompt: string) => string) {
  let last = "";
  const m = mockModel(() => fn(last));
  const original = (m.model as { doGenerate: (o: Record<string, unknown>) => Promise<unknown>; doStream: (o: Record<string, unknown>) => Promise<unknown> });
  const g = original.doGenerate.bind(original), s = original.doStream.bind(original);
  const grab = (o: Record<string, unknown>) => { last = JSON.stringify(o.prompt ?? ""); };
  original.doGenerate = (o) => { grab(o); return g(o); };
  original.doStream = (o) => { grab(o); return s(o); };
  return { ...m, prompts: () => last };
}

export const rid = (): string => Math.random().toString(36).slice(2, 10);
