import { matchesEntity, windows } from "./citations";
import type { AnswerRow, Entity, MentionRow, Prompt } from "./types";

/**
 * #177 item 5: the owned and earned gap list. Pure (no model, no network); counted from stored answers, never estimated.
 * Sources: every http(s) citation of the window's ok answers, labelled owned (the brand's domains and the Brief's site),
 * competitor (a tracked competitor's domains) or earned (everything else).
 * Gaps: questions where a competitor is named or cited and the brand never is. An answer only counts as a gap once it is judged,
 * because an unjudged answer may name the brand in its text. Rows carry no ids.
 */

export const SOURCE_LABELS = ["owned", "earned", "competitor"] as const;
export type SourceLabel = (typeof SOURCE_LABELS)[number];

export type SourceUrl = { url: string; title: string; count: number };
export type SourceRow = { domain: string; label: SourceLabel; citations: number; questions: number; urls: SourceUrl[] };
export type GapSource = { domain: string; label: SourceLabel; count: number; urls: { url: string; title: string }[] };
export type GapRow = {
  promptText: string;
  tags: string[];
  answers: number;
  gapAnswers: number;
  lastDay: string;
  engines: { engineId: string; surface: AnswerRow["surface"] }[];
  competitors: string[];
  sources: GapSource[];
};
export type GapList = {
  answers: number;
  questions: number;
  gapQuestions: number;
  ownedDomains: string[];
  counts: Record<SourceLabel, number>;
  sources: SourceRow[];
  gaps: GapRow[];
};

export type GapListInput = {
  answers: AnswerRow[];
  mentions: MentionRow[];
  entities: Entity[];
  prompts: Prompt[];
  /** Extra owned hosts, such as the host of the latest Brief's site. */
  ownedHosts?: string[];
  today: string;
  rangeDays: number;
  maxSources?: number;
  maxGaps?: number;
};

const MAX_URLS = 3;
const MAX_GAP_SOURCES = 8;
const MAX_TAGS = 10;
const MAX_COMPETITORS = 20;
const MAX_OWNED = 50;
const MAX_TITLE = 200;
const MAX_URL = 2000;
const isHttp = (url: string): boolean => /^https?:\/\//i.test(url);
const norm = (d: string): string => d.trim().toLowerCase().replace(/^www\./, "");
const owns = (domain: string, hosts: string[]): boolean => hosts.some((h) => domain === h || domain.endsWith(`.${h}`));

/** The label of one cited domain. Owned wins over competitor, so a domain the founder lists as his own is never shown as a rival's. */
export function sourceLabel(domain: string, entities: Entity[], ownedHosts: string[]): SourceLabel {
  const d = norm(domain);
  if (owns(d, ownedHosts.map(norm)) || entities.some((e) => e.enabled && e.kind === "brand" && matchesEntity(d, e))) return "owned";
  if (entities.some((e) => e.enabled && e.kind === "competitor" && matchesEntity(d, e))) return "competitor";
  return "earned";
}

type Cite = { url: string; title: string; domain: string; label: SourceLabel };

const citesOf = (a: AnswerRow, label: (d: string) => SourceLabel): Cite[] => {
  const out: Cite[] = [];
  for (const c of a.citations) {
    if (!isHttp(c.url) || c.url.length > MAX_URL) continue;
    // The domain comes from the URL itself, so the label always matches where the link goes.
    let domain: string;
    try {
      domain = norm(new URL(c.url).hostname);
    } catch {
      continue;
    }
    if (!domain) continue;
    const title = (c.title?.trim() || domain).slice(0, MAX_TITLE);
    out.push({ url: c.url, title, domain, label: label(domain) });
  }
  return out;
};

const byCountThen = <T extends { domain: string }>(count: (r: T) => number) => (x: T, y: T): number => count(y) - count(x) || x.domain.localeCompare(y.domain);

export function gapList(input: GapListInput): GapList {
  const { from } = windows(input.today, input.rangeDays);
  const answers = input.answers.filter((a) => a.status === "ok" && a.day >= from && a.day <= input.today);
  const entities = input.entities.filter((e) => e.enabled);
  const brandIds = new Set(entities.filter((e) => e.kind === "brand").map((e) => e.id));
  const competitorName = new Map(entities.filter((e) => e.kind === "competitor").map((e) => [e.id, e.name]));
  const ownedHosts = [...new Set((input.ownedHosts ?? []).map(norm).filter(Boolean))];
  const ownedDomains = [...new Set([...ownedHosts, ...entities.filter((e) => e.kind === "brand").flatMap((e) => e.domains.map(norm))])].sort();
  const label = (d: string) => sourceLabel(d, entities, ownedHosts);
  const promptById = new Map(input.prompts.map((p) => [p.id, p]));

  // Mentions count only at the answer's own judge version, and only when the judge says the entity is named.
  const judged = new Map(answers.filter((a) => a.judgeStatus === "judged" && a.judgeVersion).map((a) => [a.id, a.judgeVersion!]));
  const named = new Map<string, Set<string>>();
  for (const m of input.mentions) {
    if (!m.mentioned || judged.get(m.answerId) !== m.judgeVersion) continue;
    const set = named.get(m.answerId) ?? new Set<string>();
    set.add(m.entityId);
    named.set(m.answerId, set);
  }

  const counts: Record<SourceLabel, number> = { owned: 0, earned: 0, competitor: 0 };
  const sources = new Map<string, { label: SourceLabel; citations: number; prompts: Set<string>; urls: Map<string, SourceUrl> }>();
  type Q = { answers: number; gap: AnswerRow[]; brand: boolean; lastDay: string; cites: Map<AnswerRow, Cite[]> };
  const questions = new Map<string, Q>();

  for (const a of answers) {
    const cites = citesOf(a, label);
    for (const c of cites) {
      counts[c.label] += 1;
      const s = sources.get(c.domain) ?? { label: c.label, citations: 0, prompts: new Set<string>(), urls: new Map<string, SourceUrl>() };
      s.citations += 1;
      s.prompts.add(a.promptId);
      const u = s.urls.get(c.url) ?? { url: c.url, title: c.title, count: 0 };
      u.count += 1;
      s.urls.set(c.url, u);
      sources.set(c.domain, s);
    }
    const q: Q = questions.get(a.promptId) ?? { answers: 0, gap: [], brand: false, lastDay: a.day, cites: new Map() };
    q.answers += 1;
    if (a.day > q.lastDay) q.lastDay = a.day;
    const ids = named.get(a.id) ?? new Set<string>();
    const brandHere = cites.some((c) => c.label === "owned") || [...ids].some((id) => brandIds.has(id));
    if (brandHere) q.brand = true;
    const rivalHere = cites.some((c) => c.label === "competitor") || [...ids].some((id) => competitorName.has(id));
    if (!brandHere && rivalHere && judged.has(a.id)) {
      q.gap.push(a);
      q.cites.set(a, cites);
    }
    questions.set(a.promptId, q);
  }

  const gaps: GapRow[] = [];
  for (const [promptId, q] of questions) {
    const p = promptById.get(promptId);
    if (!p || q.brand || q.gap.length === 0) continue;
    const engines = new Map<string, GapRow["engines"][number]>();
    const rivals = new Set<string>();
    const doms = new Map<string, GapSource>();
    for (const a of q.gap) {
      engines.set(`${a.engineId}\0${a.surface}`, { engineId: a.engineId, surface: a.surface });
      for (const id of named.get(a.id) ?? []) if (competitorName.has(id)) rivals.add(competitorName.get(id)!);
      for (const c of q.cites.get(a) ?? []) {
        if (c.label === "competitor") for (const e of entities) if (e.kind === "competitor" && matchesEntity(c.domain, e)) rivals.add(e.name);
        const d = doms.get(c.domain) ?? { domain: c.domain, label: c.label, count: 0, urls: [] };
        d.count += 1;
        if (d.urls.length < MAX_URLS && !d.urls.some((u) => u.url === c.url)) d.urls.push({ url: c.url, title: c.title });
        doms.set(c.domain, d);
      }
    }
    gaps.push({
      promptText: p.text,
      tags: p.tags.slice(0, MAX_TAGS),
      answers: q.answers,
      gapAnswers: q.gap.length,
      lastDay: q.lastDay,
      engines: [...engines.values()].sort((x, y) => x.engineId.localeCompare(y.engineId) || x.surface.localeCompare(y.surface)),
      competitors: [...rivals].sort((x, y) => x.localeCompare(y)).slice(0, MAX_COMPETITORS),
      sources: [...doms.values()].sort(byCountThen((d: GapSource) => d.count)).slice(0, MAX_GAP_SOURCES),
    });
  }
  gaps.sort((x, y) => y.gapAnswers - x.gapAnswers || y.competitors.length - x.competitors.length || x.promptText.localeCompare(y.promptText));

  const sourceRows: SourceRow[] = [...sources.entries()]
    .map(([domain, s]) => ({
      domain,
      label: s.label,
      citations: s.citations,
      questions: s.prompts.size,
      urls: [...s.urls.values()].sort((x, y) => y.count - x.count || x.url.localeCompare(y.url)).slice(0, MAX_URLS),
    }))
    .sort(byCountThen((r: SourceRow) => r.citations));

  return {
    answers: answers.length,
    questions: questions.size,
    gapQuestions: gaps.length,
    ownedDomains: ownedDomains.slice(0, MAX_OWNED),
    counts,
    sources: sourceRows.slice(0, input.maxSources ?? 50),
    gaps: gaps.slice(0, input.maxGaps ?? 30),
  };
}
