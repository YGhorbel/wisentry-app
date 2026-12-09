import { matchesEntity, windows } from "./citations";
import { findEngine } from "./engines";
import type { AnswerRow, Entity, MentionRow, Prompt } from "./types";

/**
 * #177, first feature: won and lost per tracked question. Pure counting over stored answers and judge verdicts; no model, no network.
 * Per (question, engine) the latest answer in the window is the current one; the answer before it (back to the previous window) is
 * what "started" and "stopped" compare against. A company counts as named when the judge says it was mentioned (same judge version as
 * the answer) or when one of its own domains was cited. Won: the brand was named. Lost: a competitor was named and the brand was not.
 * Scope: ok, judged answers from the API surface only (every row is shown "via the API"), enabled questions, enabled competitors.
 */

export type WonLostOutcome = "won" | "lost" | "none";
/** `first`: no earlier answer to compare with. */
export type BrandChange = "started" | "stopped" | "same" | "first";
export type WonLostEvidence = { answerId: string; askedAt: string; surface: "api"; snippet: string; citations: { url: string; title: string; domain: string }[] };
export type WonLostRow = {
  promptId: string; promptText: string; engineId: string; outcome: WonLostOutcome; brandNamed: boolean; brandChange: BrandChange;
  competitorsNamed: string[]; competitorsStarted: string[]; competitorsStopped: string[];
  evidence: WonLostEvidence;
  previous: { answerId: string; askedAt: string } | null;
};
export type WonLostTotals = { questions: number; won: number; lost: number; none: number; brandStarted: number; brandStopped: number };
export type WonLost = { rows: WonLostRow[]; totals: WonLostTotals };

/**
 * Gemini is blocked by the pre-launch provider terms; it is named here as well, so it stays out even if engines.ts relaxes its terms.
 * Blocked and unknown engines are excluded through engines.ts, and so is any engine without web search (`webSearch: false`, today the
 * internal_test_only `gemini-ungrounded` test engine): it returns no citations, so it never feeds won-lost (PR #230 open item). It is named
 * here too, so it stays out even if its webSearch flag is dropped.
 */
const EXCLUDED_ENGINES = new Set(["gemini", "gemini-ungrounded"]);
export const isWonLostEngine = (id: string): boolean => {
  const e = findEngine(id);
  return !!e && e.terms !== "blocked" && e.webSearch !== false && !EXCLUDED_ENGINES.has(id);
};

const SNIPPET_MAX = 280;
const MAX_CITATIONS = 10;
const snippet = (text: string): string => {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length <= SNIPPET_MAX ? t : `${t.slice(0, SNIPPET_MAX - 1).trimEnd()}…`;
};
const norm = (domain: string) => domain.toLowerCase().replace(/^www\./, "");

export function wonLost(
  answers: AnswerRow[], mentions: MentionRow[], entities: Entity[], prompts: Prompt[],
  opts: { today: string; rangeDays: number; engineId?: string; limit?: number },
): WonLost {
  const { from, prevFrom } = windows(opts.today, opts.rangeDays);
  const text = new Map(prompts.filter((p) => p.enabled).map((p) => [p.id, p.text]));
  const brands = entities.filter((e) => e.kind === "brand");
  const competitors = entities.filter((e) => e.kind === "competitor" && e.enabled);
  const brandIds = new Set(brands.map((e) => e.id));

  const scoped = answers.filter((a) =>
    a.status === "ok" && a.surface === "api" && a.judgeStatus === "judged" && a.day >= prevFrom && a.day <= opts.today &&
    text.has(a.promptId) && isWonLostEngine(a.engineId) && (!opts.engineId || a.engineId === opts.engineId));
  const version = new Map(scoped.map((a) => [a.id, a.judgeVersion]));
  const said = new Map<string, Set<string>>();
  for (const m of mentions) {
    if (!m.mentioned || !version.has(m.answerId) || m.judgeVersion !== version.get(m.answerId)) continue;
    const s = said.get(m.answerId) ?? new Set<string>();
    s.add(m.entityId);
    said.set(m.answerId, s);
  }
  const namedIn = (a: AnswerRow): { brand: boolean; competitors: string[] } => {
    const ids = said.get(a.id) ?? new Set<string>();
    const cited = a.citations.map((c) => norm(c.domain));
    const brand = [...ids].some((id) => brandIds.has(id)) || brands.some((e) => cited.some((d) => matchesEntity(d, e)));
    const comps = competitors.filter((e) => ids.has(e.id) || cited.some((d) => matchesEntity(d, e))).map((e) => e.name);
    return { brand, competitors: [...new Set(comps)].sort((x, y) => x.localeCompare(y)) };
  };

  const groups = new Map<string, AnswerRow[]>();
  for (const a of scoped) {
    const k = `${a.promptId}\u0000${a.engineId}`;
    const g = groups.get(k) ?? [];
    g.push(a);
    groups.set(k, g);
  }

  const rows: WonLostRow[] = [];
  for (const g of groups.values()) {
    g.sort((x, y) => y.askedAt.getTime() - x.askedAt.getTime() || y.id.localeCompare(x.id));
    const cur = g[0];
    if (cur.day < from) continue; // nothing asked in this window: the question is not current
    const prev = g[1];
    const now = namedIn(cur);
    const before = prev ? namedIn(prev) : null;
    const brandChange: BrandChange = !before ? "first" : now.brand === before.brand ? "same" : now.brand ? "started" : "stopped";
    rows.push({
      promptId: cur.promptId, promptText: text.get(cur.promptId) ?? "", engineId: cur.engineId,
      outcome: now.brand ? "won" : now.competitors.length > 0 ? "lost" : "none",
      brandNamed: now.brand, brandChange,
      competitorsNamed: now.competitors,
      competitorsStarted: before ? now.competitors.filter((c) => !before.competitors.includes(c)) : [],
      competitorsStopped: before ? before.competitors.filter((c) => !now.competitors.includes(c)) : [],
      evidence: {
        answerId: cur.id, askedAt: cur.askedAt.toISOString(), surface: "api", snippet: snippet(cur.text),
        citations: [...cur.citations].sort((x, y) => x.index - y.index).slice(0, MAX_CITATIONS).map((c) => ({ url: c.url, title: c.title?.trim() || norm(c.domain), domain: norm(c.domain) })),
      },
      previous: prev ? { answerId: prev.id, askedAt: prev.askedAt.toISOString() } : null,
    });
  }

  const changed = (r: WonLostRow) => r.brandChange === "started" || r.brandChange === "stopped" || r.competitorsStarted.length > 0 || r.competitorsStopped.length > 0;
  rows.sort((x, y) => Number(changed(y)) - Number(changed(x)) || y.evidence.askedAt.localeCompare(x.evidence.askedAt) || x.promptId.localeCompare(y.promptId) || x.engineId.localeCompare(y.engineId));
  const totals: WonLostTotals = {
    questions: rows.length,
    won: rows.filter((r) => r.outcome === "won").length,
    lost: rows.filter((r) => r.outcome === "lost").length,
    none: rows.filter((r) => r.outcome === "none").length,
    brandStarted: rows.filter((r) => r.brandChange === "started").length,
    brandStopped: rows.filter((r) => r.brandChange === "stopped").length,
  };
  return { rows: rows.slice(0, opts.limit ?? 50), totals };
}
