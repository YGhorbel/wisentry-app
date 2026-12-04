import { describe, expect, it, vi } from "vitest";
import { emptyBrief, type Brief } from "../src/brief/schema";
import { brandClaims, checkAiClaims, factsFromBrief, relatedFacts, type ClaimsJudge, type Fact } from "../src/visibility/claims-check";
import type { AnswerRow, Entity, MentionRow, Prompt } from "../src/visibility/types";

const P = "dev-project";
const brand: Entity = { id: "ent_brand", projectId: P, kind: "brand", name: "Lumen", domains: ["lumen.example"], aliases: ["Lumen Skin"], entityKey: "lumen", source: "brief", enabled: true };
const rival: Entity = { ...brand, id: "ent_rival", kind: "competitor", name: "Halo", domains: ["halo.example"], aliases: [], entityKey: "halo" };
const prompt: Prompt = { id: "prm_1", projectId: P, text: "best vitamin c serum", textHash: "h", tags: [], systemTags: [], source: "brief", enabled: true };
const answer = (id: string, o: Partial<AnswerRow> = {}): AnswerRow => ({
  id, projectId: P, runId: "vrun_1", promptId: prompt.id, engineId: "chatgpt", surface: "api", modelVersion: "m", jobKey: id,
  askedAt: new Date("2026-11-10T07:00:00Z"), day: "2026-11-10", status: "ok", text: "Lumen ships only in Germany and costs a lot.", textHash: "h",
  citations: [{ url: "https://byrdie.com/a", title: "Byrdie", domain: "byrdie.com", index: 0 }], sources: [], searchQueries: [],
  inputTokens: 1, outputTokens: 1, costUsd: 0, judgeStatus: "judged", judgeVersion: "j1", ...o,
});
const mention = (answerId: string, o: Partial<MentionRow> = {}): MentionRow => ({
  projectId: P, answerId, entityId: brand.id, judgeVersion: "j1", verdict: "neutral", mentioned: true, quote: "Lumen ships only in Germany", judgeKind: "llm", judgeModel: "m", ...o,
});
const facts: Fact[] = [
  { id: "brief:countries", text: "Countries: France, Germany, Spain", origin: "founder" },
  { id: "brief:product", text: "Product: a vitamin c serum", origin: "site", url: "https://lumen.example" },
  { id: "ev_x", text: "We ship to every country in the EU.", origin: "site", url: "https://lumen.example/shipping" },
];
const base = { answers: [answer("ans_1")], mentions: [mention("ans_1")], entities: [brand, rival], prompts: [prompt], facts };

describe("factsFromBrief", () => {
  const f = (value: unknown, status: "observed" | "confirmed" | "inferred" = "observed") =>
    (status === "observed" ? { status, value, quote: `the page says ${String(value)}` } : status === "inferred" ? { status, value, basis: "guess" } : { status, value }) as never;
  it("keeps confirmed fields as the founder's and observed fields as the site's quote, never inferred or missing", () => {
    const b: Brief = { ...emptyBrief({ projectId: P, sourceUrl: "https://lumen.example", createdBy: "site" }), product: f("Lumen serum"), countries: f(["France", "Germany"], "confirmed"), audience: f("teens", "inferred") };
    const out = factsFromBrief(b);
    expect(out).toEqual([
      { id: "brief:product", text: "the page says Lumen serum", origin: "site", url: "https://lumen.example" },
      { id: "brief:countries", text: "Countries: France, Germany", origin: "founder" },
    ]);
  });
  it("gives no facts with no Brief", () => expect(factsFromBrief(null)).toEqual([]));
});

describe("brandClaims", () => {
  it("takes the brand mention quote of ok, judged answers with the same judge version", () => {
    const answers = [answer("ans_1"), answer("ans_2", { status: "failed" }), answer("ans_3", { judgeStatus: "pending" }), answer("ans_4", { judgeVersion: "j2" }), answer("ans_5")];
    const mentions = [mention("ans_1"), mention("ans_2"), mention("ans_3"), mention("ans_4"), mention("ans_5", { entityId: rival.id })];
    expect(brandClaims(answers, mentions, [brand, rival]).map((c) => c.answer.id)).toEqual(["ans_1"]);
  });
  it("skips non-mention verdicts and empty quotes, falls back to the quote span, and dedupes per engine and prompt", () => {
    const answers = [answer("ans_1"), answer("ans_2"), answer("ans_3"), answer("ans_4", { askedAt: new Date("2026-11-09T07:00:00Z") }), answer("ans_5", { engineId: "claude" })];
    const mentions = [
      mention("ans_1", { verdict: "no_info" }), mention("ans_2", { quote: "  " }), mention("ans_3", { quote: undefined, quoteStart: 0, quoteEnd: 27 }),
      mention("ans_4"), mention("ans_5"),
    ];
    const out = brandClaims(answers, mentions, [brand]);
    expect(out.map((c) => [c.answer.id, c.text])).toEqual([["ans_3", "Lumen ships only in Germany"], ["ans_5", "Lumen ships only in Germany"]]);
  });
  it("caps a claim at 500 characters and gives none with no brand entity", () => {
    const long = "Lumen " + "x".repeat(900);
    expect(brandClaims([answer("ans_1")], [mention("ans_1", { quote: long })], [brand])[0]!.text).toHaveLength(500);
    expect(brandClaims([answer("ans_1")], [mention("ans_1")], [rival])).toEqual([]);
  });
});

describe("relatedFacts", () => {
  it("ranks facts by shared words, ignoring brand names and short or common words", () => {
    expect(relatedFacts("Lumen ships only in Germany", facts, ["Lumen"]).map((x) => x.id)).toEqual(["brief:countries"]);
    expect(relatedFacts("Lumen Lumen", facts, ["Lumen"])).toEqual([]);
  });
  it("keeps at most k", () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ id: `f${i}`, text: `serum fact ${i}`, origin: "site" as const }));
    expect(relatedFacts("a serum", many, [], 5)).toHaveLength(5);
  });
});

describe("checkAiClaims", () => {
  it("labels every claim unverified (not checked) when no judge is wired, with the closest facts and the citations", async () => {
    const r = await checkAiClaims(base);
    expect(r.counts).toEqual({ supported: 0, contradicted: 0, unverified: 1 });
    expect(r.rows).toEqual([{
      promptText: "best vitamin c serum", engineId: "chatgpt", day: "2026-11-10", surface: "api", claim: "Lumen ships only in Germany",
      label: "unverified", cause: "not_checked", facts: [{ text: "Countries: France, Germany, Spain", origin: "founder" }],
      citations: [{ url: "https://byrdie.com/a", title: "Byrdie", domain: "byrdie.com" }],
    }]);
    expect(JSON.stringify(r)).not.toMatch(/ans_|ent_|prm_|brief:|ev_/);
  });

  it("labels contradicted and supported from the judge, showing only the facts it used", async () => {
    const judge: ClaimsJudge = vi.fn(async (_c, fs) => ({ verdict: "contradicted" as const, usedIds: [fs[0]!.id] }));
    const r = await checkAiClaims({ ...base, judge });
    expect(r.rows[0]).toMatchObject({ label: "contradicted", facts: [{ text: "Countries: France, Germany, Spain", origin: "founder" }] });
    expect(r.rows[0]!.cause).toBeUndefined();
    expect(judge).toHaveBeenCalledWith({ text: "Lumen ships only in Germany" }, [{ id: "brief:countries", text: "Countries: France, Germany, Spain" }]);
    const ok = await checkAiClaims({ ...base, judge: async () => ({ verdict: "supported", usedIds: ["brief:countries"] }) });
    expect(ok.counts.supported).toBe(1);
  });

  it("never calls the judge without a related fact", async () => {
    const judge = vi.fn();
    const r = await checkAiClaims({ ...base, facts: [facts[1]!], judge });
    expect(judge).not.toHaveBeenCalled();
    expect(r.rows[0]).toMatchObject({ label: "unverified", cause: "no_facts", facts: [] });
  });

  it("turns a foreign id, a bare verdict, a bad shape, unclear and a throw into unverified", async () => {
    const cases: [ClaimsJudge, string][] = [
      [async () => ({ verdict: "supported", usedIds: ["ev_other_project"] }), "bad_verdict"],
      [async () => ({ verdict: "contradicted", usedIds: [] }), "bad_verdict"],
      [async () => ({ verdict: "maybe" } as never), "bad_verdict"],
      [async () => ({ verdict: "unclear", usedIds: [] }), "unclear"],
      [async () => { throw new Error("model down"); }, "error"],
    ];
    for (const [judge, cause] of cases) {
      const r = await checkAiClaims({ ...base, judge });
      expect(r.rows[0]).toMatchObject({ label: "unverified", cause });
    }
  });

  it("stops calling the judge past the budget", async () => {
    const answers = ["chatgpt", "claude", "perplexity"].map((e, i) => answer(`ans_${i}`, { engineId: e }));
    const judge = vi.fn(async () => ({ verdict: "supported" as const, usedIds: ["brief:countries"] }));
    const r = await checkAiClaims({ ...base, answers, mentions: answers.map((a) => mention(a.id)), judge, maxJudgeCalls: 2 });
    expect(judge).toHaveBeenCalledTimes(2);
    expect(r.rows.map((x) => x.cause ?? x.label)).toEqual(["supported", "supported", "budget"]);
  });

  it("keeps only http(s) citations, at most 10, and labels scraped answers by surface", async () => {
    const cites = [{ url: "javascript:alert(1)", domain: "x", index: 0 }, ...Array.from({ length: 12 }, (_, i) => ({ url: `https://s${i}.example/p`, domain: `s${i}.example`, index: i + 1 }))];
    const r = await checkAiClaims({ ...base, answers: [answer("ans_1", { citations: cites, surface: "scraped" })] });
    expect(r.rows[0]!.surface).toBe("scraped");
    expect(r.rows[0]!.citations).toHaveLength(10);
    expect(r.rows[0]!.citations[0]).toEqual({ url: "https://s0.example/p", title: "s0.example", domain: "s0.example" });
  });

  it("caps the rows", async () => {
    const answers = Array.from({ length: 8 }, (_, i) => answer(`ans_${i}`, { promptId: `prm_${i}` }));
    const r = await checkAiClaims({ ...base, answers, mentions: answers.map((a) => mention(a.id)), maxClaims: 3 });
    expect(r.rows).toHaveLength(3);
    expect(r.rows[0]!.promptText).toBe("");
  });
});
