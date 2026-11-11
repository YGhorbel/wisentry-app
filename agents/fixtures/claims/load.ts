import { readFileSync } from "node:fs";
import { newEvidenceId, newSourceId, type ClaimInput } from "../../src/ledger/schema";
import { sha256, type LedgerStore } from "../../src/ledger/store";

/** Loads the synthetic ledger and labelled claims for the Verifier exit check (CI test and live eval). */
export type FixtureClaim = {
  name: string; text: string; claimType: ClaimInput["claimType"]; strength: ClaimInput["strength"]; kind: ClaimInput["kind"];
  window?: ClaimInput["window"]; evidence: string[]; extraIds?: Array<"invented" | "other-project" | "malformed">;
  judgeLabel?: "supported" | "partial" | "unsupported"; scriptedJudge?: "unavailable";
  expected: { status: "verified" | "downgraded" | "rejected" | "unverified" | "invalid"; reasons: string[]; kind?: string; strength?: string };
};
const read = <T,>(name: string): T => JSON.parse(readFileSync(new URL(`./${name}`, import.meta.url), "utf8")) as T;

export async function loadFixtures(store: LedgerStore, projectId: string, otherProjectId: string) {
  const ledger = read<{ now: string; sources: Array<{ key: string; thread: string; lang?: string; published: string; text: string }>; evidence: Array<{ key: string; source: string; quote: string }>; otherProject: { source: { lang: string; published: string; text: string }; quote: string } }>("ledger.json");
  const srcIds = new Map<string, string>();
  for (const s of ledger.sources) {
    const doc = await store.addSource({ id: newSourceId(), projectId, url: `https://fixture.invalid/${s.key}`, sourceType: "fixture", fetchedAt: s.published, publishedAt: s.published, language: s.lang, text: s.text, textHash: sha256(`${projectId}${s.text}`), threadKey: s.thread });
    srcIds.set(s.key, doc.id);
  }
  const evIds = new Map<string, string>();
  for (const e of ledger.evidence) evIds.set(e.key, (await store.addEvidence({ projectId, sourceId: srcIds.get(e.source)!, quote: e.quote, kind: "observed", confidence: 0.9 })).id);
  const o = ledger.otherProject;
  const os = await store.addSource({ id: newSourceId(), projectId: otherProjectId, url: "https://fixture.invalid/other", sourceType: "fixture", fetchedAt: o.source.published, publishedAt: o.source.published, language: o.source.lang, text: o.source.text, textHash: sha256(`${otherProjectId}${o.source.text}`), threadKey: "other" });
  const otherEvidenceId = (await store.addEvidence({ projectId: otherProjectId, sourceId: os.id, quote: o.quote, kind: "observed", confidence: 0.9 })).id;

  const claims = read<FixtureClaim[]>("claims.json").map((c) => {
    const ids = c.evidence.map((k) => evIds.get(k) ?? (() => { throw new Error(`fixture ${c.name}: unknown evidence key ${k}`); })());
    for (const x of c.extraIds ?? []) ids.push(x === "invented" ? newEvidenceId() : x === "other-project" ? otherEvidenceId : "evidence-7");
    const input = { text: c.text, claimType: c.claimType, evidenceIds: ids, strength: c.strength, kind: c.kind, ...(c.window ? { window: c.window } : {}) };
    return { fixture: c, input };
  });
  return { now: new Date(ledger.now), claims };
}

export type FixtureRow = {
  name: string; expected: FixtureClaim["expected"]; judgeLabel?: FixtureClaim["judgeLabel"];
  got: { status: string; reasons: string[]; kind?: string; strength?: string };
  judgeVerdict?: string; judgeReached: boolean; judgeCause?: string; judgeReason?: string; scripted?: boolean;
};

/** Runs every fixture claim through `verifyClaims`, one at a time, and records what happened. */
export async function runFixtures(store: LedgerStore, judge: import("../../src/ledger/judge").Judge, projectId: string, otherProjectId: string): Promise<{ rows: FixtureRow[]; usage: { inputTokens: number; outputTokens: number } }> {
  const { verifyClaims } = await import("../../src/ledger/verify");
  const { now, claims } = await loadFixtures(store, projectId, otherProjectId);
  const rows: FixtureRow[] = [];
  const usage = { inputTokens: 0, outputTokens: 0 };
  for (const { fixture, input } of claims) {
    let reached = false;
    let last: Awaited<ReturnType<import("../../src/ledger/judge").Judge>> | undefined;
    const spy: import("../../src/ledger/judge").Judge = async (c, k, o) => { reached = true; last = await judge(c, k, o); return last; };
    const out = await verifyClaims({ projectId, runId: `run-${fixture.name}`, claims: [input] }, { store, judge: spy, now: () => now });
    usage.inputTokens += out.usage.inputTokens; usage.outputTokens += out.usage.outputTokens;
    const c = out.claims[0];
    rows.push({
      name: fixture.name, expected: fixture.expected, judgeLabel: fixture.judgeLabel, judgeReached: reached,
      got: c ? { status: c.status, reasons: c.reasons, kind: c.kind, strength: c.strength } : { status: out.counts.invalid ? "invalid" : "none", reasons: [] },
      judgeVerdict: c?.judge?.verdict,
      judgeCause: last?.kind === "unverified" ? last.cause : undefined,
      judgeReason: last?.kind === "verdict" ? last.reason : undefined,
      scripted: fixture.scriptedJudge !== undefined,
    });
  }
  return { rows, usage };
}
