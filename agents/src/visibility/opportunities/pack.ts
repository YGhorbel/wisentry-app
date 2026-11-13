import { logFailure } from "../../brief/log";
import { defang, quoteBlock } from "../../insights/prompt";
import { newSourceId } from "../../ledger/schema";
import { sha256, type LedgerStore } from "../../ledger/store";
import type { CitationCategory } from "../citations";
import { windows } from "../citations";
import { sourceGaps } from "../gaps";
import type { VisStore } from "../store";

/**
 * V3-d evidence pack. For the top source gaps, the stored answers behind them become ledger sources (type "answer": the answer text, then the
 * list of sources the engine cited), and two kinds of evidence are cut from each: the sentence where the judge saw a competitor named, and the
 * line that cites the gap domain. The writer sees only these quotes and counts; the Verifier checks its claims against the same rows.
 */
export type PackEvidence = { id: string; kind: "mention" | "citation"; quote: string };
export type PackDomain = {
  domain: string; category: CitationCategory; gapAnswers: number; brandAnswers: number; competitors: string[]; prompts: string[]; evidence: PackEvidence[];
};
export type GapPack = {
  brand: string; domains: PackDomain[]; prompt: string;
  /** Digit strings the writer may use: every number it was shown. */
  allowedNumbers: Set<string>;
  counts: { gapDomains: number; sources: number; evidence: number; quoteMissing: number; answersSkipped: number };
};
export type PackDeps = { ledger: LedgerStore; store: VisStore };
export type PackOpts = { today: string; rangeDays: number; maxDomains?: number; maxAnswers?: number };

const HOST = /^[a-z0-9]([a-z0-9.-]{0,98}[a-z0-9])?$/;
const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();
export const numbersIn = (s: string): string[] => s.match(/\d+/g) ?? [];

export async function buildGapPack(deps: PackDeps, projectId: string, opts: PackOpts): Promise<GapPack> {
  const { from } = windows(opts.today, opts.rangeDays);
  const [answers, entities, prompts] = await Promise.all([
    deps.store.readAnswers(projectId, { fromDay: from, limit: 5000 }), deps.store.listEntities(projectId), deps.store.listPrompts(projectId),
  ]);
  const judged = answers.filter((a) => a.status === "ok" && a.judgeStatus === "judged");
  const mentions = judged.length ? await deps.store.readMentions(projectId, judged.map((a) => a.id)) : [];
  const gaps = sourceGaps(answers, mentions, entities, prompts, { today: opts.today, rangeDays: opts.rangeDays, limit: opts.maxDomains ?? 5 });

  const byId = new Map(answers.map((a) => [a.id, a]));
  const promptOf = new Map(prompts.map((p) => [p.id, p]));
  const competitor = new Map(entities.filter((e) => e.kind === "competitor").map((e) => [e.id, e.name]));
  const counts = { gapDomains: gaps.length, sources: 0, evidence: 0, quoteMissing: 0, answersSkipped: 0 };
  const domains: PackDomain[] = [];

  for (const g of gaps) {
    if (!HOST.test(g.domain)) continue; // a domain goes into an attribute: only a plain host name is accepted
    const evidence: PackEvidence[] = [];
    for (const answerId of g.answerIds.slice(0, opts.maxAnswers ?? 3)) {
      const a = byId.get(answerId);
      const named = mentions.filter((m) => m.answerId === answerId && m.mentioned && m.judgeVersion === a?.judgeVersion && competitor.has(m.entityId) && m.quote);
      if (!a || named.length === 0) { counts.answersSkipped++; continue; }
      const language = promptOf.get(a.promptId)?.language ?? "en";
      const lines = a.citations.map((c) => `- ${oneLine(c.title ?? c.domain)} (${c.url})`);
      const text = `${a.text}\n\n[Sources cited by the engine]\n${lines.join("\n")}`;
      const when = a.askedAt.toISOString();
      try {
        const source = await deps.ledger.addSource({
          id: newSourceId(), projectId, url: `https://answers.wisentry.invalid/${a.id}`, sourceType: "answer", fetchedAt: when, publishedAt: when,
          language, text, textHash: sha256(text), threadKey: `answer:${a.id}`,
        });
        counts.sources++;
        const add = async (kind: PackEvidence["kind"], quote: string): Promise<void> => {
          try {
            const e = await deps.ledger.addEvidence({ projectId, sourceId: source.id, quote, kind: "observed", confidence: 0.9, language, publishedAt: when });
            evidence.push({ id: e.id, kind, quote: e.quote }); counts.evidence++;
          } catch (err) { counts.quoteMissing++; logFailure("opportunities.evidence", err); }
        };
        await add("mention", named[0].quote!);
        const citeLine = a.citations.findIndex((c) => c.domain.toLowerCase().replace(/^www\./, "") === g.domain);
        if (citeLine >= 0) await add("citation", lines[citeLine]);
      } catch (err) { counts.answersSkipped++; logFailure("opportunities.source", err); }
    }
    if (evidence.length === 0) continue;
    domains.push({
      domain: g.domain, category: g.category, gapAnswers: g.gapAnswers, brandAnswers: g.brandAnswers, competitors: g.competitors,
      prompts: g.prompts.map((id) => promptOf.get(id)?.text ?? "").filter(Boolean), evidence,
    });
  }

  const brand = entities.find((e) => e.kind === "brand")?.name ?? "the brand";
  const blocks = domains.map((d) =>
    `<domain name="${d.domain}" category="${d.category}" gapAnswers="${d.gapAnswers}" brandAnswers="${d.brandAnswers}" competitors="${d.competitors.map(defang).join("; ").replace(/"/g, "")}">\n` +
    `${d.prompts.slice(0, 5).map((t) => `<prompt>${defang(t).slice(0, 200)}</prompt>`).join("\n")}\n` +
    `${d.evidence.map((e) => quoteBlock(e)).join("\n")}\n</domain>`);
  const prompt = `<brand>${defang(brand).slice(0, 80)}</brand>\n${blocks.join("\n")}\nWrite the opportunities.`;
  // Ledger ids are random letters and digits: the digits inside them are not numbers the writer was shown.
  const shown = prompt.replace(/\bev_[a-z0-9]{20}\b/g, "");
  return { brand, domains, prompt, allowedNumbers: new Set(numbersIn(shown)), counts };
}
