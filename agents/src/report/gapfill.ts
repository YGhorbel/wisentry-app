import { briefBlock, quoteBlock } from "../insights/prompt";
import type { Gap } from "../insights/schema";
import { runMode, type ModeDeps } from "../insights/run";
import { confidenceOf } from "../insights/schema";
import type { Brief } from "../brief/schema";
import { logFailure } from "../brief/log";
import { REDACT } from "../enrich/facts";
import { admitEvidence } from "../ledger/admit";
import { newSourceId } from "../ledger/schema";
import type { LedgerStore } from "../ledger/store";
import { detectLanguage, normalisePostText } from "../listener/normalise";
import { buildQueries } from "../listener/query";
import { sha256, canonicalUrl } from "../listener/post";
import { BudgetRefused, SourceError, type SourceAdapter } from "../listener/sources/types";
import type { Budget } from "../listener/budget";
import type { GatheredClaim, Gathered, WritableSection } from "./gather";

/**
 * Gap-fill (02 5.6, 04 3.3): a thin section may trigger ONE targeted, quoted, capped search. Everything found goes through the one admission path
 * (`admitEvidence`: injection scan, quote must be in the stored text), the matching insight mode drafts claims on that new evidence only, and the Verifier
 * checks them; only `verified` claims join the section. Paid calls are quoted against the run budget before each call. Replay adapter in v1; a live adapter
 * is wired only behind a flag (R-e). Nothing here throws.
 */
export const GAPFILL_CAP = 3;
export const MIN_CLAIMS_PER_SECTION = 2;
export const MAX_FETCH_PER_GAP = 2;
export const MAX_QUOTES_PER_PAGE = 3;
const PAGE_CHARS = 8000;
const SECTION_ORDER: WritableSection[] = ["audience", "demand_objections"];

/** Drafts claims on the new evidence only and returns the verified ones. Supplied by the caller (real: `createClaimMaker`; tests: a fake). */
export type ClaimMaker = (a: { section: WritableSection; evidence: Array<{ id: string; quote: string }> }) => Promise<GatheredClaim[]>;
export type GapFillDeps = { adapter: SourceAdapter; ledger: LedgerStore; budget: Budget; makeClaims: ClaimMaker; signal?: AbortSignal };
export type GapFillResult = { claims: Record<WritableSection, GatheredClaim[]>; gaps: Gap[]; counts: Record<string, number> };

const pay = (budget: Budget) => (usd: number): boolean => { if (!budget.quote("paid", { usd })) return false; budget.spend("paid", { usd }); return true; };

/** Code-chosen quotes: whole sentences of 40 to 280 characters that contain a word from the Brief's keywords. Nothing is written by a model. */
export function pickQuotes(text: string, keywords: string[], max = MAX_QUOTES_PER_PAGE): string[] {
  const words = keywords.flatMap((k) => k.toLowerCase().match(/\p{L}{4,}/gu) ?? []);
  const out: string[] = [];
  for (const { segment } of new Intl.Segmenter("en", { granularity: "sentence" }).segment(text)) {
    const s = segment.trim();
    if (s.length < 40 || s.length > 280) continue;
    if (words.length && !words.some((w) => s.toLowerCase().includes(w))) continue;
    out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

const keywordsOf = (brief: Brief): string[] => (brief.keywords.status !== "missing" && Array.isArray(brief.keywords.value) ? brief.keywords.value : []);

export async function gapFill(deps: GapFillDeps, input: { projectId: string; brief: Brief; sections: Gathered["sections"] }): Promise<GapFillResult> {
  const out: GapFillResult = { claims: { audience: [], demand_objections: [] }, gaps: [], counts: { gaps: 0, searches: 0, pages: 0, evidence: 0, claims: 0, injectionBlocked: 0, noResult: 0, capped: 0 } };
  const c = (k: string, n = 1) => { out.counts[k] = (out.counts[k] ?? 0) + n; };
  const thin = SECTION_ORDER.filter((s) => input.sections[s].length < MIN_CLAIMS_PER_SECTION);
  const queries = buildQueries(input.brief, { perSource: 5, plain: true }).queries;
  const p = pay(deps.budget);
  let stopped = false;

  for (const [i, section] of thin.entries()) {
    if (i >= GAPFILL_CAP) { c("capped"); out.gaps.push({ reason: "gapfill_capped" }); continue; }
    if (stopped) { out.gaps.push({ reason: "budget" }); continue; }
    c("gaps");
    const q = queries[i % Math.max(queries.length, 1)];
    const evidence: Array<{ id: string; quote: string }> = [];
    try {
      if (q && deps.budget.quote("page", {})) {
        c("searches");
        const { hits } = await deps.adapter.search(q, 0, { pay: p, signal: deps.signal });
        for (const hit of hits.slice(0, MAX_FETCH_PER_GAP)) {
          if (!deps.budget.quote("page", {})) break;
          deps.budget.spend("page", {});
          let page;
          try { page = await deps.adapter.fetch(hit.url, { pay: p, signal: deps.signal }); } catch (e) {
            if (e instanceof SourceError) { c("pageFailed"); continue; } // one dead page does not end the search
            throw e;
          }
          c("pages");
          const text = normalisePostText(page.text, PAGE_CHARS).replace(/[<>]/g, " ").replace(REDACT, "[removed]");
          const quotes = pickQuotes(text, keywordsOf(input.brief));
          if (quotes.length === 0) continue;
          const url = canonicalUrl(page.url);
          const r = await admitEvidence(deps.ledger, {
            projectId: input.projectId, scanInjection: true, tolerant: true, minQuoteChars: 40, onError: (stage, e) => logFailure(`report.gapfill.${stage}`, e),
            source: { id: newSourceId(), projectId: input.projectId, url, sourceType: deps.adapter.paid ? "linkup" : "post", fetchedAt: page.fetchedAt, ...(page.postedAt ? { publishedAt: page.postedAt } : {}), language: detectLanguage(text), text, textHash: sha256(text), threadKey: url },
            quotes: quotes.map((quote) => ({ quote, kind: "observed" as const, confidence: 0.5 })),
          });
          c("injectionBlocked", r.skipped.injection_blocked ?? 0);
          for (const e of r.evidence) { evidence.push({ id: e.record.id, quote: e.record.quote }); c("evidence"); }
        }
      }
    } catch (e) {
      if (e instanceof BudgetRefused) stopped = true;
      else if (!(e instanceof SourceError)) logFailure("report.gapfill", e); // a source error is a normal miss; its kind is not needed here
    }
    if (evidence.length === 0) { c("noResult"); out.gaps.push({ reason: stopped ? "budget" : "gapfill_no_result" }); continue; }
    try {
      const made = await deps.makeClaims({ section, evidence });
      out.claims[section].push(...made); c("claims", made.length);
      if (made.length === 0) { c("noResult"); out.gaps.push({ reason: "gapfill_no_result" }); }
    } catch (e) {
      logFailure("report.gapfill.claims", e); c("noResult"); out.gaps.push({ reason: "gapfill_no_result" });
    }
  }
  return out;
}

const MODE_OF: Record<WritableSection, "segments" | "objections"> = { audience: "segments", demand_objections: "objections" };

/** The real claim maker: the matching insight mode on the new evidence only, claims through the Verifier, verified ones kept (V3-d item 99). */
export function createClaimMaker(deps: ModeDeps, ctx: { projectId: string; reportId: string; brief: Brief; budget: Budget; signal?: AbortSignal }): ClaimMaker {
  return async ({ section, evidence }) => {
    const prompt = `${briefBlock(ctx.brief)}\n${evidence.map((e) => quoteBlock(e)).join("\n")}\nWrite the claims.`;
    const res = await runMode(deps, { projectId: ctx.projectId, runId: ctx.reportId, mode: MODE_OF[section], prompt, budget: ctx.budget, signal: ctx.signal });
    const ids = new Set(res.insights.map((i) => i.claimId));
    const claims = (await deps.ledger.getClaims(ctx.projectId, ctx.reportId)).filter((cl) => ids.has(cl.id) && cl.status === "verified");
    const out: GatheredClaim[] = [];
    for (const cl of claims) {
      const ev = await deps.ledger.getEvidence(ctx.projectId, cl.evidenceIds);
      out.push({
        claimId: cl.id, text: cl.text, claimType: cl.claimType, strength: cl.strength, kind: cl.kind, confidence: confidenceOf(cl.status, cl.strength),
        evidenceIds: cl.evidenceIds, quotes: cl.evidenceIds.flatMap((id) => ev.get(id)?.quote ?? []), sourceCount: new Set([...ev.values()].map((e) => e.sourceId)).size, runId: ctx.reportId,
      });
    }
    return out;
  };
}
