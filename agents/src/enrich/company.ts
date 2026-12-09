import { z } from "zod";
import { newSourceId } from "../ledger/schema";
import type { LedgerStore } from "../ledger/store";
import { BudgetRefused, type LinkupClient } from "../linkup/client";
import { fetchMarkdown } from "../linkup/fetch-page";
import { linkupEstimate } from "../linkup/prices";
import { linkupQuery } from "../linkup/query-guard";
import type { Brief } from "../brief/schema";
import { admitEvidence } from "../ledger/admit";
import { scanForInjection } from "../brief/injection";
import type { Budget } from "../listener/budget";
import type { Clock } from "../listener/freshness";
import { detectLanguage, normalisePostText } from "../listener/normalise";
import { sha256 } from "../listener/post";
import { entryForUrl, isQueryable, queryable, safeUrl, type DomainEntry } from "../listener/sources/domains";
import { SourceError, type Pay } from "../listener/sources/types";
import { bothBudgets } from "../spend/charge";
import { holdUsdFromEnv } from "../spend/config";
import { openProjectBudget, type SpendDeps } from "../spend/project-budget";
import type { Extract } from "./extract";
import { REDACT, filterFacts, pricingSpan, type FactField, type RawFact } from "./facts";

/**
 * Company enrichment (brick 5c). COMPANY-LEVEL ONLY: what the company does, product categories, whether a pricing page exists,
 * funding or size if the page states it, target audience. No people data, no job changes, no LinkedIn or other platform profiles,
 * no email or contact lookups: that is personal data and rule R5 (the lead chain, brick 11). Facts need a quote that is a real span of
 * the fetched page; the rest are dropped and counted. Kept facts are written to the ledger as observed evidence on a "page" source.
 * Only Linkup search and fetch are called, only for hosts on the competitor allow-list, and every paid call is quoted first.
 */
const CACHE_DAYS = 7;
const DAY_MS = 86_400_000;
const MAX_COMPETITORS = 5;
const PAGE_CHARS = 20_000;
const PRICING_PATH = /\/(pricing|plans?)(\/|$)/i;

export type EnrichFact = { field: FactField; value: string; evidenceId: string };
export type EnrichStatus = "ok" | "cached" | "domain_not_allowed" | "site_not_found" | "budget" | "failed";
export type EnrichResult = { status: EnrichStatus; facts: EnrichFact[]; counts: Record<string, number> };

/** Time-stamped values, project scoped. Memory only for now: the Postgres twin arrives with the Brief-finalize wiring (part 4). */
export interface EnrichCache {
  get(projectId: string, key: string): Promise<{ at: string; data: unknown } | undefined>;
  put(projectId: string, key: string, data: unknown, at: string): Promise<void>;
}
export function memoryEnrichCache(): EnrichCache {
  const m = new Map<string, { at: string; data: unknown }>();
  return {
    async get(p, k) { return m.get(`${p}\0${k}`); },
    async put(p, k, data, at) { m.set(`${p}\0${k}`, { at, data }); },
  };
}

export type EnrichDeps = {
  client: LinkupClient; domains: DomainEntry[]; ledger: LedgerStore; cache: EnrichCache; extract: Extract; budget: Budget; clock: Clock; model: string; signal?: AbortSignal;
  /** Monthly spend record (P07). When set, each lookup is charged to it and refused at the limit. */
  spend?: SpendDeps;
  /** The caller's Mastra workflow run id, written on each spend event (H18). No workflow runs enrichment yet. */
  wfRunId?: string;
};

const CachedDomain = z.object({ facts: z.array(z.object({ field: z.string(), value: z.string(), evidenceId: z.string() })) });
const CachedFacts = z.array(z.object({ field: z.string(), value: z.string(), quote: z.string() }));
const slugOf = (s: string): string => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");

function hostOf(input: string): string | undefined {
  try { return new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`).hostname.toLowerCase().replace(/^www\./, ""); } catch { return undefined; }
}

/** Dollars held in the monthly record for one company lookup (SPEND_HOLD_USD_ENRICH). */
export const enrichHoldUsd = (env: Record<string, string | undefined> = process.env): number => holdUsdFromEnv(env, "SPEND_HOLD_USD_ENRICH", 0.25);

/**
 * One company lookup. With `deps.spend` it is charged to the project's monthly record (P07): a hold at the start, Linkup dollars and extraction
 * tokens settled against it, and a refused hold means nothing is sent (status "budget"). The run's own `budget` stays as an extra brake.
 */
export async function enrichCompany(deps: EnrichDeps, projectId: string, company: { name: string; domain?: string }): Promise<EnrichResult> {
  if (!deps.spend) return enrichInner(deps, projectId, company);
  const pb = await openProjectBudget(deps.spend, { projectId, runKind: "enrich", runId: `enrich:${crypto.randomUUID()}`, holdUsd: enrichHoldUsd(), linkup: true, ...(deps.wfRunId ? { wfRunId: deps.wfRunId } : {}) });
  if (!pb.ok) {
    console.warn(JSON.stringify({ level: "warn", step: "enrich.capped", reason: pb.reason })); // ids and rule names only
    return { status: "budget", facts: [], counts: { [pb.reason]: 1 } }; // H21b: day_cap, total_day_cap, monthly_cap or total_cap
  }
  try {
    const r = await enrichInner({ ...deps, budget: bothBudgets(deps.budget, pb.budget) }, projectId, company);
    const why = r.status === "budget" ? pb.stopReason() : undefined; // #192 Q5: name the cap that stopped it (a Linkup day cap, say)
    return why ? { ...r, counts: { ...r.counts, [why]: (r.counts[why] ?? 0) + 1 } } : r;
  } finally {
    await pb.close();
  }
}

async function enrichInner(deps: EnrichDeps, projectId: string, company: { name: string; domain?: string }): Promise<EnrichResult> {
  const counts: Record<string, number> = {};
  const c = (k: string, n = 1): void => { counts[k] = (counts[k] ?? 0) + n; };
  const done = (status: EnrichStatus, facts: EnrichFact[] = []): EnrichResult => ({ status, facts, counts });
  const pay: Pay = (usd, op) => { const e = linkupEstimate(usd, op); if (!deps.budget.quote("paid", e)) return false; deps.budget.spend("paid", e); return true; }; // tagged, so the Linkup day caps count it
  const now = deps.clock();
  const fresh = (at: string): boolean => now.getTime() - Date.parse(at) < CACHE_DAYS * DAY_MS;
  const competitors = queryable(deps.domains, "competitor");
  const nameKey = `enrich-name-v1:${slugOf(company.name)}`;

  /** Maps a failed call to a stop (returns a status) or a counted skip (returns undefined). */
  const failure = (e: unknown, what: string): EnrichStatus | undefined => {
    if (e instanceof BudgetRefused) return "budget";
    if (e instanceof SourceError && (e.kind === "auth" || e.kind === "payment")) { c(`stop_${e.kind}`); return "failed"; }
    c(`${what}Failed`);
    return undefined;
  };

  // 1. Which domain? A given one must be a queryable competitor entry; otherwise it is found with one scoped search.
  let domain: string | undefined;
  let results: { type: string; url: string }[] | undefined;
  if (company.domain) {
    const host = hostOf(company.domain);
    const entry = host ? entryForUrl(deps.domains, `https://${host}`) : undefined;
    if (!entry || entry.type !== "competitor" || !isQueryable(entry)) return done("domain_not_allowed");
    domain = entry.domain;
  } else {
    const known = CachedDomain.extend({ domain: z.string() }).safeParse((await deps.cache.get(projectId, nameKey))?.data);
    const entry = known.success ? deps.domains.find((d) => d.domain === known.data.domain) : undefined;
    if (entry && entry.type === "competitor" && isQueryable(entry)) domain = entry.domain;
  }
  const cachedDomain = domain ? await deps.cache.get(projectId, `enrich-domain-v1:${domain}`) : undefined;
  if (domain && cachedDomain && fresh(cachedDomain.at)) {
    const parsed = CachedDomain.safeParse(cachedDomain.data);
    if (parsed.success) return done("cached", parsed.data.facts as EnrichFact[]);
  }

  // 2. One search: finds the site when no domain is given, and the pricing and about pages either way.
  if (competitors.length === 0 || (domain && !competitors.some((d) => d.domain === domain))) return done("domain_not_allowed");
  try {
    results = await deps.client.search({ q: linkupQuery([{ field: "competitor", text: company.name }, { field: "fixed", text: "pricing plans about company" }]), depth: "standard", outputType: "searchResults", includeDomains: domain ? [domain] : competitors.map((d) => d.domain), maxResults: 10 }, pay, deps.signal);
  } catch (e) {
    const s = failure(e, "search");
    return done(s ?? "failed");
  }
  c("searches");
  if (!domain) {
    const slug = slugOf(company.name);
    for (const r of results) {
      const e = r.type === "text" ? entryForUrl(deps.domains, r.url) : undefined;
      const label = e ? slugOf(e.domain.split(".")[0]) : "";
      if (e && e.type === "competitor" && isQueryable(e) && slug.length >= 3 && (label.includes(slug) || slug.includes(label))) { domain = e.domain; break; }
    }
    if (!domain) return done("site_not_found");
    await deps.cache.put(projectId, nameKey, { domain, facts: [] }, now.toISOString());
  }

  // 3. Pages: the homepage (built from the allow-list, not from a result) plus at most one pricing and one about page on the same host.
  const pageUrls = [`https://${domain}/`];
  const seen = new Set(pageUrls);
  // Only the homepage and one pricing page: about pages list staff, and this is company-level only. URLs are rebuilt, never forwarded as given.
  for (const r of results) {
    const clean = r.type === "text" ? safeUrl(deps.domains, r.url) : undefined;
    if (!clean || seen.has(clean) || entryForUrl(deps.domains, clean)?.domain !== domain || !PRICING_PATH.test(new URL(clean).pathname)) continue;
    seen.add(clean); pageUrls.push(clean); break;
  }

  const facts: EnrichFact[] = [];
  const have = new Set<string>();
  let stop: EnrichStatus | undefined;
  let pagesRead = 0;
  let extracted = 0; // pages whose facts were read (fresh or cached); an outage must not look like "no facts"
  for (const url of pageUrls) {
    let md: string;
    try { md = await fetchMarkdown(deps.client, url, pay, { signal: deps.signal, maxChars: 60_000 }); } catch (e) { stop = failure(e, "page"); if (stop) break; continue; }
    // The text we store is the text the model sees. Emails, phone numbers and profile links are removed before anything is stored (company-level only).
    const text = normalisePostText(md, PAGE_CHARS).replace(/[<>]/g, " ").replace(REDACT, "[removed]");
    pagesRead++;
    if (scanForInjection(text).length > 0) { c("pagesSkippedInjection"); continue; }
    const textHash = sha256(text);
    // P3: the one admission path (source first, quotes after extraction).
    const src = (await admitEvidence(deps.ledger, { projectId, source: { id: newSourceId(), projectId, url, sourceType: "page", fetchedAt: now.toISOString(), language: detectLanguage(text), text, textHash, threadKey: domain }, quotes: [], tolerant: true })).source;
    if (!src) { c("sourceFailed"); continue; }

    const key = `enrich-extract-v1:${textHash}:${deps.model}`;
    let raw: RawFact[] | undefined;
    const hit = CachedFacts.safeParse((await deps.cache.get(projectId, key))?.data);
    if (hit.success) { raw = hit.data as RawFact[]; extracted++; }
    else {
      if (!deps.budget.quote("model", { inputTokens: Math.ceil(Math.min(text.length, 12_000) / 4) + 500, outputTokens: 600, modelId: deps.model })) { stop = "budget"; break; }
      const res = await deps.extract(text, { signal: deps.signal });
      deps.budget.spend("model", { inputTokens: res.usage?.inputTokens ?? Math.ceil(Math.min(text.length, 12_000) / 4), outputTokens: res.usage?.outputTokens ?? 0, modelId: deps.model });
      c("modelCalls");
      if (res.kind !== "ok") { c("extractFailed"); continue; }
      raw = res.out.facts as RawFact[];
      extracted++;
      await deps.cache.put(projectId, key, raw, now.toISOString());
    }

    const { kept, dropped } = filterFacts(raw, text);
    for (const [rule, n] of Object.entries(dropped)) c(`dropped:${rule}`, n);
    const candidates = [...kept];
    if (PRICING_PATH.test(new URL(url).pathname)) {
      const span = pricingSpan(text);
      if (span) candidates.push({ field: "pricing_page", value: "yes", quote: span });
    }
    for (const f of candidates) {
      const id = `${f.field}\0${f.value.toLowerCase()}`;
      if (have.has(id)) continue;
      const r = await admitEvidence(deps.ledger, { projectId, sourceId: src.id, text: src.text, tolerant: true, quotes: [{ quote: f.quote, kind: "observed", confidence: 0.7, language: src.language }] });
      if (r.evidence[0]) {
        have.add(id);
        facts.push({ field: f.field, value: f.value, evidenceId: r.evidence[0].record.id });
        c("kept");
      } else c("evidenceFailed");
    }
  }

  if (stop) return done(stop, facts);
  if (pagesRead === 0 || extracted === 0) return done("failed", facts); // nothing is cached: the next call tries again
  await deps.cache.put(projectId, `enrich-domain-v1:${domain}`, { facts }, now.toISOString());
  return done("ok", facts);
}

/** Names from the Brief's competitors field (only values that are observed, inferred or confirmed), at most 5. A payment, auth or budget stop ends the loop. */
export async function enrichCompetitors(deps: EnrichDeps, projectId: string, brief: Brief): Promise<EnrichResult[]> {
  const f = brief.competitors;
  if (!(f.status === "observed" || f.status === "inferred" || f.status === "confirmed") || !Array.isArray(f.value)) return [];
  const names: string[] = [];
  for (const n of f.value) if (typeof n === "string" && n.trim() && !names.some((x) => x.toLowerCase() === n.trim().toLowerCase())) names.push(n.trim());
  const out: EnrichResult[] = [];
  for (const name of names.slice(0, MAX_COMPETITORS)) {
    const r = await enrichCompany(deps, projectId, { name });
    out.push(r);
    if (r.status === "budget" || r.counts.stop_payment || r.counts.stop_auth) break;
  }
  return out;
}
