/**
 * AI claims check (#177 item 2; #182 P5 and K8: parity with Peec and Profound, not a moat). What answer engines say about the brand
 * (the brand mention quote of each stored, judged answer) is labelled against the founder's facts: supported, contradicted or
 * unverified. Pure: the caller reads the stores and passes the judge. No judge means no check (every claim is `not_checked`), so a
 * read never spends. Rows carry no ids. Claim and fact text are data, never instructions, and are never logged.
 */
import { z } from "zod";
import type { Brief } from "../brief/schema";
import { isMention, type AnswerRow, type Entity, type MentionRow, type Prompt } from "./types";

export type FactOrigin = "founder" | "site";
/** One fact the claim is checked against. `id` stays inside this module and the judge; it never reaches a row. */
export type Fact = { id: string; text: string; origin: FactOrigin; url?: string };
export type ClaimsJudgeResult = { verdict: "supported" | "contradicted" | "unclear"; usedIds: string[] };
/** Injected. Gets the claim and its related facts only; must name the facts a supported or contradicted verdict rests on. */
export type ClaimsJudge = (claim: { text: string }, facts: readonly { id: string; text: string }[]) => Promise<ClaimsJudgeResult>;

export type ClaimLabel = "supported" | "contradicted" | "unverified";
export type UnverifiedCause = "no_facts" | "not_checked" | "unclear" | "bad_verdict" | "error" | "budget";
export type ClaimRow = {
  promptText: string; engineId: string; day: string; surface: AnswerRow["surface"]; claim: string;
  label: ClaimLabel; cause?: UnverifiedCause;
  /** Supported or contradicted: the facts the label rests on. Unverified: the closest facts, so the founder can check. */
  facts: { text: string; origin: FactOrigin; url?: string }[];
  citations: { url: string; title: string; domain: string }[];
};
export type ClaimsCheck = { rows: ClaimRow[]; counts: Record<ClaimLabel, number> };

export const MAX_CLAIM_CHARS = 500;
export const MAX_FACT_CHARS = 300;
export const MAX_CLAIMS = 50;
export const MAX_JUDGE_CALLS = 20;
export const MAX_CITATIONS = 10;
const RELATED_K = 5;

const LABELS: Partial<Record<keyof Brief, string>> = {
  product: "Product", oneLiner: "What it is", audience: "Audience", problem: "Problem", competitors: "Competitors", countries: "Countries", languages: "Languages",
};
const clip = (s: string, n: number): string => s.trim().slice(0, n);
const valueText = (v: unknown): string => (Array.isArray(v) ? v.join(", ") : typeof v === "string" ? v : "");

/** Confirmed fields are the founder's word; observed fields are the site's own quote. Inferred and missing fields are never facts. */
export function factsFromBrief(brief: Brief | null): Fact[] {
  if (!brief) return [];
  const out: Fact[] = [];
  for (const [key, label] of Object.entries(LABELS) as [keyof Brief, string][]) {
    const f = brief[key] as { status: string; value?: unknown; quote?: string } | undefined;
    if (!f) continue;
    if (f.status === "confirmed" && valueText(f.value)) out.push({ id: `brief:${key}`, text: clip(`${label}: ${valueText(f.value)}`, MAX_FACT_CHARS), origin: "founder" });
    else if (f.status === "observed" && f.quote?.trim()) out.push({ id: `brief:${key}`, text: clip(f.quote, MAX_FACT_CHARS), origin: "site", ...(brief.sourceUrl ? { url: brief.sourceUrl } : {}) });
  }
  return out;
}

const norm = (s: string): string => s.toLowerCase().replace(/\s+/g, " ").trim();

/** The brand's claims: newest first, one per engine, prompt and claim text. Only ok answers judged at the mention's judge version. */
export function brandClaims(answers: AnswerRow[], mentions: MentionRow[], entities: Entity[]): { answer: AnswerRow; text: string }[] {
  const brandIds = new Set(entities.filter((e) => e.kind === "brand").map((e) => e.id));
  if (brandIds.size === 0) return [];
  const byAnswer = new Map<string, MentionRow>();
  for (const m of mentions) if (brandIds.has(m.entityId) && isMention(m.verdict) && !byAnswer.has(`${m.answerId}\0${m.judgeVersion}`)) byAnswer.set(`${m.answerId}\0${m.judgeVersion}`, m);
  const seen = new Set<string>();
  const out: { answer: AnswerRow; text: string }[] = [];
  const sorted = answers.map((a, i) => ({ a, i })).sort((x, y) => y.a.askedAt.getTime() - x.a.askedAt.getTime() || x.i - y.i).map((x) => x.a);
  for (const a of sorted) {
    if (a.status !== "ok" || a.judgeStatus !== "judged" || !a.judgeVersion) continue;
    const m = byAnswer.get(`${a.id}\0${a.judgeVersion}`);
    if (!m) continue;
    const span = m.quoteStart !== undefined && m.quoteEnd !== undefined && m.quoteEnd > m.quoteStart ? a.text.slice(m.quoteStart, m.quoteEnd) : "";
    const text = clip(m.quote?.trim() ? m.quote : span, MAX_CLAIM_CHARS);
    if (!text) continue;
    const key = `${a.engineId}\0${a.promptId}\0${norm(text)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ answer: a, text });
  }
  return out;
}

const STOPWORDS = new Set([
  "about", "also", "and", "are", "been", "best", "but", "can", "does", "each", "every", "for", "from", "good", "great", "has", "have",
  "into", "its", "just", "like", "many", "more", "most", "much", "only", "other", "over", "some", "such", "than", "that", "their",
  "them", "then", "there", "these", "they", "this", "very", "well", "were", "what", "when", "which", "while", "with", "your",
]);
const tokens = (s: string, skip: Set<string>): Set<string> =>
  new Set(s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 4 && !STOPWORDS.has(w) && !skip.has(w)));

/** Facts sharing words with the claim, most shared first, at most `k`. Brand names never count as a shared word. */
export function relatedFacts(claim: string, facts: readonly Fact[], brandNames: readonly string[], k = RELATED_K): Fact[] {
  const skip = tokens(brandNames.join(" "), new Set());
  const want = tokens(claim, skip);
  if (want.size === 0) return [];
  return facts
    .map((f, i) => ({ f, i, n: [...tokens(f.text, skip)].filter((w) => want.has(w)).length }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n || a.i - b.i)
    .slice(0, k)
    .map((x) => x.f);
}

const JudgeOut = z.object({ verdict: z.enum(["supported", "contradicted", "unclear"]), usedIds: z.array(z.string().max(80)).max(RELATED_K) });
const isHttp = (u: string): boolean => /^https?:\/\//i.test(u);
const shown = (f: Fact): ClaimRow["facts"][number] => ({ text: f.text, origin: f.origin, ...(f.url ? { url: f.url } : {}) });

type Verdict = { label: ClaimLabel; cause?: UnverifiedCause; facts: Fact[] };
async function judgeOne(judge: ClaimsJudge, text: string, related: Fact[]): Promise<Verdict> {
  const unverified = (cause: UnverifiedCause): Verdict => ({ label: "unverified", cause, facts: related });
  let raw: unknown;
  try { raw = await judge({ text }, related.map((f) => ({ id: f.id, text: f.text }))); } catch { return unverified("error"); }
  const out = JudgeOut.safeParse(raw);
  if (!out.success) return unverified("bad_verdict");
  if (out.data.verdict === "unclear") return unverified("unclear");
  const byId = new Map(related.map((f) => [f.id, f]));
  const used = [...new Set(out.data.usedIds)];
  if (used.length === 0 || used.some((id) => !byId.has(id))) return unverified("bad_verdict");
  return { label: out.data.verdict, facts: used.map((id) => byId.get(id)!) };
}

export async function checkAiClaims(input: {
  answers: AnswerRow[]; mentions: MentionRow[]; entities: Entity[]; prompts: Prompt[]; facts: Fact[];
  judge?: ClaimsJudge; maxJudgeCalls?: number; maxClaims?: number;
}): Promise<ClaimsCheck> {
  const prompts = new Map(input.prompts.map((p) => [p.id, p.text]));
  const names = input.entities.filter((e) => e.kind === "brand").flatMap((e) => [e.name, ...e.aliases]);
  const budget = input.maxJudgeCalls ?? MAX_JUDGE_CALLS;
  const counts: Record<ClaimLabel, number> = { supported: 0, contradicted: 0, unverified: 0 };
  const rows: ClaimRow[] = [];
  let calls = 0;
  for (const { answer: a, text } of brandClaims(input.answers, input.mentions, input.entities).slice(0, input.maxClaims ?? MAX_CLAIMS)) {
    const related = relatedFacts(text, input.facts, names);
    let v: Verdict;
    if (related.length === 0) v = { label: "unverified", cause: "no_facts", facts: [] };
    else if (!input.judge) v = { label: "unverified", cause: "not_checked", facts: related };
    else if (calls >= budget) v = { label: "unverified", cause: "budget", facts: related };
    else { calls++; v = await judgeOne(input.judge, text, related); }
    counts[v.label]++;
    rows.push({
      promptText: prompts.get(a.promptId) ?? "", engineId: a.engineId, day: a.day, surface: a.surface, claim: text,
      label: v.label, ...(v.cause ? { cause: v.cause } : {}), facts: v.facts.map(shown),
      citations: a.citations.filter((c) => isHttp(c.url)).slice(0, MAX_CITATIONS).map((c) => ({ url: c.url.slice(0, 2000), title: clip(c.title ?? c.domain, 200) || c.domain, domain: c.domain })),
    });
  }
  return { rows, counts };
}
