import { scanForInjection } from "../../src/brief/injection";
import { emptyBrief, type Brief } from "../../src/brief/schema";
import { DEFAULT_BUDGET } from "../../src/listener/budget";
import type { Classify, ClassifyResult } from "../../src/listener/classifier";
import type { ListenerDeps } from "../../src/listener/state";
import { replayAdapter } from "../../src/listener/sources/replay";
import type { SourceAdapter } from "../../src/listener/sources/types";
import { memoryListenerStore } from "../../src/listener/store";
import { fakeEmbedder } from "../../src/ledger/embed";
import { memoryLedgerStore } from "../../src/ledger/store";

export const FIXTURES = new URL("../../fixtures/listener/", import.meta.url).pathname;
export const NOW = new Date("2026-11-04T12:00:00Z");
export const FETCHED_AT = "2026-11-04T00:00:00Z";
const f = <T,>(value: T) => ({ status: "observed" as const, value, quote: "q" });
export const rid = (): string => Math.random().toString(36).slice(2, 10);

export function budgetBrief(projectId: string, over: Partial<Brief> = {}): Brief {
  return { ...emptyBrief({ projectId, createdBy: "site" }), problem: f("tracking shared expenses"), audience: f("couples"), keywords: f(["budget app"]), targetCommunities: f(["r/budgetfan"]), ...over };
}

/** A scripted classifier: counts calls, never touches a network. The quote is the post title, which is always a span of the stored text. */
export function fakeClassify(over: Partial<ClassifyResult> | ((t: string) => ClassifyResult) = {}): Classify & { calls: number } {
  const fn = (async (post: { title: string; text: string }) => {
    const rules = scanForInjection(`${post.title}\n${post.text}`); // the real S01 scans before the call
    if (rules.length) return { kind: "blocked", rules } as ClassifyResult;
    fn.calls++;
    if (typeof over === "function") return over(post.title);
    return { kind: "ok", out: { reason: "asks for an app", label: "request", intentStrength: "high", fit: true, quote: post.title }, usage: { inputTokens: 100, outputTokens: 30 }, ...over } as ClassifyResult;
  }) as unknown as Classify & { calls: number };
  fn.calls = 0;
  return fn;
}

export function makeDeps(over: Partial<ListenerDeps> & { brief?: Brief; adapter?: SourceAdapter; now?: () => Date } = {}) {
  const store = over.store ?? memoryListenerStore();
  const ledger = over.ledger ?? memoryLedgerStore();
  const classify = (over.classify as ReturnType<typeof fakeClassify>) ?? fakeClassify();
  const embedder = fakeEmbedder();
  const adapter = over.adapter ?? replayAdapter({ dir: FIXTURES, fetchedAt: FETCHED_AT });
  const deps: ListenerDeps = {
    adapters: [adapter], store, ledger, classify, classifierModel: "test/classifier", embedder, embedModel: "test/embed",
    briefs: { latest: async (p) => over.brief ?? budgetBrief(p) }, clock: over.now ?? (() => NOW), budget: { ...DEFAULT_BUDGET }, ...over,
  };
  return { deps, store, ledger, classify, embedder, adapter };
}

export type SyntheticBrief = { niche: string; problem: string; audience: string; keywords: string[]; communities: string[] };
export async function loadBriefs(): Promise<SyntheticBrief[]> {
  return JSON.parse((await import("node:fs")).readFileSync(`${FIXTURES}briefs.json`, "utf8"));
}
export const briefFrom = (projectId: string, b: SyntheticBrief): Brief =>
  budgetBrief(projectId, { problem: f(b.problem), audience: f(b.audience), keywords: f(b.keywords), targetCommunities: f(b.communities) });
