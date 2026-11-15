import { categoryOf, matchesEntity, windows, type CitationCategory } from "./citations";
import type { AnswerRow, Entity, MentionRow, Prompt } from "./types";

/**
 * V3-c: where competitors are cited and the brand is not. Pure counting over stored answers and judge verdicts; no model.
 * Scope as in citations.ts: ok answers inside the window of `rangeDays` days ending `today`, compared with the window before it.
 */

export type ContentGap = { id: string; value: string; competitorCitationCount: number; brandCitationCount: number; uniqueCompetitors: number; brandAbsent: boolean };
export type SourceGap = {
  domain: string; category: CitationCategory; gapAnswers: number; brandAnswers: number; prompts: string[]; competitors: string[];
  /** The gap answers behind `gapAnswers`, newest first: the evidence an opportunity can cite. */
  answerIds: string[];
  urls: { url: string; title: string; count: number }[];
};
export type CitationChanges = {
  newUrls: { url: string; domain: string; count: number; promptCount: number; category: CitationCategory }[];
  droppedUrls: { url: string; domain: string; previousCount: number; currentCount: 0; category: CitationCategory }[];
  newDomains: { domain: string; count: number; category: CitationCategory }[];
  droppedDomains: { domain: string; previousCount: number; category: CitationCategory }[];
};

const inWindow = (answers: AnswerRow[], from: string, to: string): AnswerRow[] => answers.filter((a) => a.status === "ok" && a.day >= from && a.day <= to);
const byCountThen = <T extends { count?: number }>(key: (x: T) => string) => (x: T, y: T): number => (y.count ?? 0) - (x.count ?? 0) || key(x).localeCompare(key(y));

/**
 * Per prompt: citations that point at a tracked competitor's own domains, against citations that point at the brand's. `brandAbsent` is true
 * when the brand's domains were cited zero times for that prompt. Only prompts with at least one competitor citation are listed, most first.
 */
export function contentGaps(answers: AnswerRow[], entities: Entity[], prompts: Prompt[], opts: { today: string; rangeDays: number; limit?: number }): ContentGap[] {
  const { from } = windows(opts.today, opts.rangeDays);
  const competitors = entities.filter((e) => e.kind === "competitor");
  const brands = entities.filter((e) => e.kind === "brand");
  const text = new Map(prompts.map((p) => [p.id, p.text]));
  const per = new Map<string, { comp: number; brand: number; who: Set<string> }>();
  for (const a of inWindow(answers, from, opts.today)) {
    const row = per.get(a.promptId) ?? { comp: 0, brand: 0, who: new Set<string>() };
    for (const c of a.citations) {
      const d = c.domain.toLowerCase().replace(/^www\./, "");
      const hit = competitors.filter((e) => matchesEntity(d, e));
      if (hit.length > 0) { row.comp++; for (const e of hit) row.who.add(e.id); }
      if (brands.some((e) => matchesEntity(d, e))) row.brand++;
    }
    per.set(a.promptId, row);
  }
  return [...per.entries()]
    .filter(([, r]) => r.comp > 0)
    .map(([id, r]) => ({ id, value: text.get(id) ?? "", competitorCitationCount: r.comp, brandCitationCount: r.brand, uniqueCompetitors: r.who.size, brandAbsent: r.brand === 0 }))
    .sort((x, y) => y.competitorCitationCount - x.competitorCitationCount || x.id.localeCompare(y.id))
    .slice(0, opts.limit ?? 20);
}

/**
 * Third-party domains cited in answers where a tracked competitor was named and the brand was not ("gap answers"), judged answers only.
 * `brandAnswers` is how often the same domain was cited in an answer that did name the brand: a domain with many gap answers and none
 * there is the clearest place the brand is missing. The brand's and competitors' own domains are not listed (they are not places to be listed).
 */
export function sourceGaps(answers: AnswerRow[], mentions: MentionRow[], entities: Entity[], prompts: Prompt[], opts: { today: string; rangeDays: number; limit?: number }): SourceGap[] {
  const { from } = windows(opts.today, opts.rangeDays);
  const brandIds = new Set(entities.filter((e) => e.kind === "brand").map((e) => e.id));
  const compName = new Map(entities.filter((e) => e.kind === "competitor").map((e) => [e.id, e.name]));
  const mentioned = new Map<string, Set<string>>(); // answer id -> entity ids named in it (only rows of the judge version recorded on the answer)
  const version = new Map(answers.map((a) => [a.id, a.judgeVersion]));
  for (const m of mentions) {
    if (!m.mentioned || m.judgeVersion !== version.get(m.answerId)) continue;
    (mentioned.get(m.answerId) ?? mentioned.set(m.answerId, new Set()).get(m.answerId)!).add(m.entityId);
  }
  type Acc = { gap: number; brand: number; prompts: Set<string>; competitors: Set<string>; answers: string[]; urls: Map<string, { title: string; count: number }> };
  const per = new Map<string, Acc>();
  const judged = inWindow(answers, from, opts.today).filter((x) => x.judgeStatus === "judged").sort((x, y) => y.askedAt.getTime() - x.askedAt.getTime() || x.id.localeCompare(y.id)); // newest first
  for (const a of judged) {
    const named = mentioned.get(a.id) ?? new Set<string>();
    const brandNamed = [...named].some((id) => brandIds.has(id));
    const rivals = [...named].filter((id) => compName.has(id));
    const isGap = !brandNamed && rivals.length > 0;
    if (!isGap && !brandNamed) continue;
    for (const domain of new Set(a.citations.map((c) => c.domain.toLowerCase().replace(/^www\./, "")))) {
      const cat = categoryOf(domain, entities);
      if (cat === "brand" || cat === "competitor") continue;
      const acc: Acc = per.get(domain) ?? { gap: 0, brand: 0, prompts: new Set<string>(), competitors: new Set<string>(), answers: [], urls: new Map() };
      if (isGap) {
        acc.gap++; acc.answers.push(a.id); acc.prompts.add(a.promptId); for (const r of rivals) acc.competitors.add(compName.get(r)!);
        for (const c of a.citations) if (c.domain.toLowerCase().replace(/^www\./, "") === domain) {
          const u = acc.urls.get(c.url) ?? { title: c.title ?? domain, count: 0 };
          u.count++; acc.urls.set(c.url, u);
        }
      } else acc.brand++;
      per.set(domain, acc);
    }
  }
  const text = new Map(prompts.map((p) => [p.id, p.text]));
  return [...per.entries()]
    .filter(([, a]) => a.gap > 0)
    .map(([domain, a]) => ({
      domain, category: categoryOf(domain, entities), gapAnswers: a.gap, brandAnswers: a.brand,
      prompts: [...a.prompts].filter((id) => text.has(id)).sort(), competitors: [...a.competitors].sort(), answerIds: a.answers,
      urls: [...a.urls.entries()].map(([url, u]) => ({ url, ...u })).sort(byCountThen((u) => u.url)).slice(0, 3),
    }))
    .sort((x, y) => y.gapAnswers - x.gapAnswers || x.brandAnswers - y.brandAnswers || x.domain.localeCompare(y.domain))
    .slice(0, opts.limit ?? 20);
}

/** New and dropped URLs and domains: present in this window and absent from the previous one, and the other way round. Most-cited first, 10 each. */
export function citationChanges(answers: AnswerRow[], entities: Entity[], opts: { today: string; rangeDays: number }): CitationChanges {
  const { from, prevFrom } = windows(opts.today, opts.rangeDays);
  const now = inWindow(answers, from, opts.today);
  const before = inWindow(answers, prevFrom, from).filter((a) => a.day < from);
  const tally = (rows: AnswerRow[]) => {
    const urls = new Map<string, { domain: string; count: number; prompts: Set<string> }>();
    const domains = new Map<string, number>();
    for (const a of rows) for (const c of a.citations) {
      const u = urls.get(c.url) ?? { domain: c.domain, count: 0, prompts: new Set<string>() };
      u.count++; u.prompts.add(a.promptId); urls.set(c.url, u);
      domains.set(c.domain, (domains.get(c.domain) ?? 0) + 1);
    }
    return { urls, domains };
  };
  const cur = tally(now);
  const prev = tally(before);
  return {
    newUrls: [...cur.urls.entries()].filter(([url]) => !prev.urls.has(url)).map(([url, u]) => ({ url, domain: u.domain, count: u.count, promptCount: u.prompts.size, category: categoryOf(u.domain, entities) }))
      .sort(byCountThen((x) => x.url)).slice(0, 10),
    droppedUrls: [...prev.urls.entries()].filter(([url]) => !cur.urls.has(url)).map(([url, u]) => ({ url, domain: u.domain, previousCount: u.count, currentCount: 0 as const, category: categoryOf(u.domain, entities) }))
      .sort((x, y) => y.previousCount - x.previousCount || x.url.localeCompare(y.url)).slice(0, 10),
    newDomains: [...cur.domains.entries()].filter(([d]) => !prev.domains.has(d)).map(([domain, count]) => ({ domain, count, category: categoryOf(domain, entities) }))
      .sort(byCountThen((x) => x.domain)).slice(0, 10),
    droppedDomains: [...prev.domains.entries()].filter(([d]) => !cur.domains.has(d)).map(([domain, previousCount]) => ({ domain, previousCount, category: categoryOf(domain, entities) }))
      .sort((x, y) => y.previousCount - x.previousCount || x.domain.localeCompare(y.domain)).slice(0, 10),
  };
}
