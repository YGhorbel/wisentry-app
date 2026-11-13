import { describe, expect, it } from "vitest";
import { citationChanges, contentGaps, sourceGaps } from "../src/visibility/gaps";
import type { AnswerRow, Citation, Entity, MentionRow, Prompt } from "../src/visibility/types";

const P = "proj1";
const ent = (kind: Entity["kind"], name: string, domains: string[]): Entity => ({ id: `ent_${name}`, projectId: P, kind, name, domains, aliases: [], entityKey: domains[0] ?? name, source: "user", enabled: true });
const LUMEN = ent("brand", "Lumen", ["lumen.example"]);
const HALO = ent("competitor", "Halo", ["halo.example"]);
const FIELD = ent("competitor", "Fieldnote", ["fieldnote.example"]);
const ENTITIES = [LUMEN, HALO, FIELD];
const prompt = (id: string, text: string): Prompt => ({ id, projectId: P, text, textHash: id, tags: [], systemTags: [], source: "user", enabled: true });
const PROMPTS = [prompt("p1", "best serum"), prompt("p2", "lumen vs halo")];
const cite = (url: string, index = 0, title?: string): Citation => ({ url, title, domain: new URL(url).host, index });
const ans = (id: string, day: string, promptId: string, citations: Citation[], over: Partial<AnswerRow> = {}): AnswerRow => ({
  id, projectId: P, runId: "r", promptId, engineId: "chatgpt", surface: "api", modelVersion: "m", jobKey: id, askedAt: new Date(`${day}T10:00:00Z`), day,
  status: "ok", text: "t", textHash: "h", citations, sources: [], searchQueries: [], inputTokens: 1, outputTokens: 1, costUsd: 0, judgeStatus: "judged", judgeVersion: "j1", ...over,
});
const named = (answerId: string, ...entities: Entity[]): MentionRow[] => entities.map((e) => ({ projectId: P, answerId, entityId: e.id, judgeVersion: "j1", verdict: "neutral", mentioned: true, judgeKind: "llm", judgeModel: "fake" }));

const today = "2026-11-10"; // window 2026-11-04 .. 2026-11-10; previous 2026-10-28 .. 2026-11-03
const answers = [
  ans("A1", "2026-11-10", "p1", [cite("https://byrdie.com/best", 0, "Best serums"), cite("https://halo.example/p", 1)]),
  ans("A2", "2026-11-09", "p1", [cite("https://byrdie.com/best", 0, "Best serums"), cite("https://reddit.com/r/x", 1, "Thread")]),
  ans("A3", "2026-11-08", "p2", [cite("https://byrdie.com/vs", 0), cite("https://lumen.example/a", 1), cite("https://halo.example/q", 2)]),
  ans("A4", "2026-11-07", "p1", [cite("https://allure.com/a")]),
  ans("A5", "2026-11-06", "p2", [cite("https://allure.com/a")], { judgeStatus: "pending", judgeVersion: undefined }),
  ans("A6", "2026-11-02", "p1", [cite("https://byrdie.com/old"), cite("https://glamour.com/x", 1)]),
  ans("A7", "2026-11-01", "p2", [cite("https://halo.example/old")]),
];
const mentions = [...named("A1", HALO), ...named("A2", HALO, FIELD), ...named("A3", LUMEN, HALO)];

describe("contentGaps", () => {
  it("counts competitor and brand citations per prompt and flags the prompts where the brand is never cited", () => {
    expect(contentGaps(answers, ENTITIES, PROMPTS, { today, rangeDays: 7 })).toEqual([
      { id: "p1", value: "best serum", competitorCitationCount: 1, brandCitationCount: 0, uniqueCompetitors: 1, brandAbsent: true },
      { id: "p2", value: "lumen vs halo", competitorCitationCount: 1, brandCitationCount: 1, uniqueCompetitors: 1, brandAbsent: false },
    ]);
  });
  it("lists nothing when no competitor domain was cited, and respects the limit", () => {
    expect(contentGaps([answers[3]], ENTITIES, PROMPTS, { today, rangeDays: 7 })).toEqual([]);
    expect(contentGaps(answers, ENTITIES, PROMPTS, { today, rangeDays: 7, limit: 1 })).toHaveLength(1);
  });
});

describe("sourceGaps", () => {
  const gaps = sourceGaps(answers, mentions, ENTITIES, PROMPTS, { today, rangeDays: 7 });
  it("lists third-party domains cited where a competitor was named and the brand was not", () => {
    expect(gaps.map((g) => g.domain)).toEqual(["byrdie.com", "reddit.com"]);
    expect(gaps[0]).toMatchObject({ gapAnswers: 2, brandAnswers: 1, prompts: ["p1"], competitors: ["Fieldnote", "Halo"], category: "other" });
    expect(gaps[0].urls).toEqual([{ url: "https://byrdie.com/best", title: "Best serums", count: 2 }]);
    expect(gaps[1]).toMatchObject({ domain: "reddit.com", gapAnswers: 1, brandAnswers: 0, category: "social", competitors: ["Fieldnote", "Halo"] });
  });
  it("leaves out the brand's and competitors' own domains, answers that name nobody, and unjudged answers", () => {
    const domains = gaps.map((g) => g.domain);
    expect(domains).not.toContain("halo.example");
    expect(domains).not.toContain("lumen.example");
    expect(domains).not.toContain("allure.com"); // A4 names nobody, A5 is not judged
  });
  it("ignores verdicts of another judge version than the one recorded on the answer", () => {
    const stale = mentions.map((m) => ({ ...m, judgeVersion: "old" }));
    expect(sourceGaps(answers, stale, ENTITIES, PROMPTS, { today, rangeDays: 7 })).toEqual([]);
  });
  it("does not count a mention that the judge marked as not a mention", () => {
    const notNamed = mentions.map((m) => ({ ...m, mentioned: false }));
    expect(sourceGaps(answers, notNamed, ENTITIES, PROMPTS, { today, rangeDays: 7 })).toEqual([]);
  });
});

describe("citationChanges", () => {
  const ch = citationChanges(answers, ENTITIES, { today, rangeDays: 7 });
  it("lists URLs seen now and not before, most cited first", () => {
    expect(ch.newUrls.map((u) => [u.url, u.count, u.promptCount])).toEqual([
      ["https://allure.com/a", 2, 2], ["https://byrdie.com/best", 2, 1], ["https://byrdie.com/vs", 1, 1], ["https://halo.example/p", 1, 1], ["https://halo.example/q", 1, 1], ["https://lumen.example/a", 1, 1], ["https://reddit.com/r/x", 1, 1],
    ]);
    expect(ch.newUrls.find((u) => u.url === "https://halo.example/p")?.category).toBe("competitor");
  });
  it("lists URLs and domains cited before and not now", () => {
    expect(ch.droppedUrls.map((u) => [u.url, u.previousCount, u.currentCount])).toEqual([["https://byrdie.com/old", 1, 0], ["https://glamour.com/x", 1, 0], ["https://halo.example/old", 1, 0]]);
    expect(ch.droppedDomains).toEqual([{ domain: "glamour.com", previousCount: 1, category: "other" }]); // byrdie and halo are still cited
  });
  it("lists domains that appear for the first time", () => {
    expect(ch.newDomains).toEqual([{ domain: "allure.com", count: 2, category: "other" }, { domain: "lumen.example", count: 1, category: "brand" }, { domain: "reddit.com", count: 1, category: "social" }]);
  });
  it("is empty with no answers", () => {
    expect(citationChanges([], ENTITIES, { today, rangeDays: 7 })).toEqual({ newUrls: [], droppedUrls: [], newDomains: [], droppedDomains: [] });
  });
});
