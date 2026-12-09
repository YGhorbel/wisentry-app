import { describe, expect, it } from "vitest";
import { gapList, sourceLabel } from "../src/visibility/gap-list";
import type { AnswerRow, Citation, Entity, MentionRow, Prompt } from "../src/visibility/types";

const P = "dev-project";
const ent = (id: string, kind: Entity["kind"], name: string, domains: string[]): Entity => ({ id, projectId: P, kind, name, domains, aliases: [], entityKey: id, source: "brief", enabled: true });
const brand = ent("ent_brand", "brand", "Lumen", ["lumen.example"]);
const rival = ent("ent_rival", "competitor", "Glow", ["glow.example"]);
const rival2 = ent("ent_rival2", "competitor", "Shine", ["shine.example"]);
const entities = [brand, rival, rival2];
const prompt = (id: string, text: string, tags: string[] = []): Prompt => ({ id, projectId: P, text, textHash: id, tags, systemTags: [], source: "user", enabled: true });
const prompts = [prompt("prm_a", "best vitamin c serum", ["compare"]), prompt("prm_b", "gentle serum for sensitive skin"), prompt("prm_c", "where to buy serum")];
const cite = (url: string, title?: string, index = 0): Citation => {
  const domain = new URL(url).hostname;
  return { url, domain, index, ...(title ? { title } : {}) };
};
let n = 0;
const answer = (promptId: string, citations: Citation[], o: Partial<AnswerRow> = {}): AnswerRow => ({
  id: `ans_${String(n++).padStart(20, "0")}`, projectId: P, runId: "vrun_x", promptId, engineId: "chatgpt", surface: "api", modelVersion: "m", jobKey: `j${n}`,
  askedAt: new Date("2026-11-10T07:00:00Z"), day: "2026-11-10", status: "ok", text: "answer text", textHash: "h",
  citations, sources: [], searchQueries: [], inputTokens: 1, outputTokens: 1, costUsd: 0, judgeStatus: "judged", judgeVersion: "j1", ...o,
});
const named = (a: AnswerRow, e: Entity, o: Partial<MentionRow> = {}): MentionRow => ({
  projectId: P, answerId: a.id, entityId: e.id, judgeVersion: a.judgeVersion ?? "j1", verdict: "neutral", mentioned: true, judgeKind: "llm", judgeModel: "m", ...o,
});
const opts = { today: "2026-11-11", rangeDays: 30 };

describe("sourceLabel", () => {
  it("labels the brand's and the Brief's domains owned, a competitor's competitor, and the rest earned", () => {
    expect(sourceLabel("lumen.example", entities, [])).toBe("owned");
    expect(sourceLabel("shop.lumen.example", entities, [])).toBe("owned");
    expect(sourceLabel("lumen.shop", entities, ["lumen.shop"])).toBe("owned");
    expect(sourceLabel("glow.example", entities, [])).toBe("competitor");
    expect(sourceLabel("byrdie.com", entities, [])).toBe("earned");
    expect(sourceLabel("notlumen.example", entities, [])).toBe("earned");
  });
});

describe("gapList", () => {
  it("splits every cited source of the window into owned, earned and competitor, most cited first", () => {
    const a1 = answer("prm_a", [cite("https://lumen.example/p", "Lumen serum"), cite("https://byrdie.com/a", "Byrdie", 1), cite("https://www.byrdie.com/b", undefined, 2)]);
    const a2 = answer("prm_b", [cite("https://glow.example/x", "Glow"), cite("https://byrdie.com/a", "Byrdie", 1)]);
    const r = gapList({ answers: [a1, a2], mentions: [named(a1, brand)], entities, prompts, ownedHosts: [], ...opts });
    expect(r.answers).toBe(2);
    expect(r.questions).toBe(2);
    expect(r.counts).toEqual({ owned: 1, earned: 3, competitor: 1 });
    expect(r.ownedDomains).toEqual(["lumen.example"]);
    expect(r.sources[0]).toEqual({
      domain: "byrdie.com", label: "earned", citations: 3, questions: 2,
      urls: [{ url: "https://byrdie.com/a", title: "Byrdie", count: 2 }, { url: "https://www.byrdie.com/b", title: "byrdie.com", count: 1 }],
    });
    expect(r.sources.map((s) => [s.domain, s.label])).toEqual([["byrdie.com", "earned"], ["glow.example", "competitor"], ["lumen.example", "owned"]]);
  });

  it("lists a question where a competitor is named or cited and the brand never is, with the domains cited there", () => {
    const a1 = answer("prm_b", [cite("https://byrdie.com/a", "Byrdie"), cite("https://glow.example/x", "Glow", 1)], { engineId: "perplexity", day: "2026-11-09" });
    const a2 = answer("prm_b", [cite("https://allure.com/z", "Allure")], { engineId: "chatgpt" });
    const r = gapList({ answers: [a1, a2], mentions: [named(a2, rival2)], entities, prompts, ownedHosts: [], ...opts });
    expect(r.gapQuestions).toBe(1);
    expect(r.gaps).toEqual([{
      promptText: "gentle serum for sensitive skin", tags: [], answers: 2, gapAnswers: 2, lastDay: "2026-11-10",
      engines: [{ engineId: "chatgpt", surface: "api" }, { engineId: "perplexity", surface: "api" }],
      competitors: ["Glow", "Shine"],
      sources: [
        { domain: "allure.com", label: "earned", count: 1, urls: [{ url: "https://allure.com/z", title: "Allure" }] },
        { domain: "byrdie.com", label: "earned", count: 1, urls: [{ url: "https://byrdie.com/a", title: "Byrdie" }] },
        { domain: "glow.example", label: "competitor", count: 1, urls: [{ url: "https://glow.example/x", title: "Glow" }] },
      ],
    }]);
  });

  it("is not a gap when the brand is named or its own site is cited in any answer of the question", () => {
    const named1 = answer("prm_a", [cite("https://byrdie.com/a")]);
    const gap1 = answer("prm_a", [cite("https://byrdie.com/a")]);
    const owned = answer("prm_c", [cite("https://lumen.shop/p")], { judgeStatus: "pending", judgeVersion: undefined });
    const gap2 = answer("prm_c", [cite("https://glow.example/x")]);
    const r = gapList({
      answers: [named1, gap1, owned, gap2], mentions: [named(named1, brand), named(gap1, rival)], entities, prompts, ownedHosts: ["lumen.shop"], ...opts,
    });
    expect(r.gaps).toEqual([]);
    expect(r.ownedDomains).toEqual(["lumen.example", "lumen.shop"]);
  });

  it("needs a judged answer and a mention at the answer's judge version; a not-mentioned verdict names no one", () => {
    const pending = answer("prm_a", [cite("https://glow.example/x")], { judgeStatus: "pending", judgeVersion: undefined });
    const stale = answer("prm_b", [cite("https://byrdie.com/a")], { judgeVersion: "j2" });
    const notNamed = answer("prm_c", [cite("https://byrdie.com/a")]);
    const r = gapList({
      answers: [pending, stale, notNamed],
      mentions: [named(stale, rival, { judgeVersion: "j1" }), named(notNamed, rival, { mentioned: false, verdict: "no_info" })],
      entities, prompts, ownedHosts: [], ...opts,
    });
    expect(r.gaps).toEqual([]);
    expect(r.counts.competitor).toBe(1);
  });

  it("counts only ok answers inside the window and http(s) citations, and skips unknown prompts", () => {
    const old = answer("prm_a", [cite("https://glow.example/x")], { day: "2026-10-01" });
    const failed = answer("prm_a", [cite("https://glow.example/x")], { status: "failed" });
    const unsafe = answer("prm_b", [{ url: "javascript:alert(1)", domain: "evil.example", index: 0 }, cite("https://glow.example/x", undefined, 1)]);
    const orphan = answer("prm_gone", [cite("https://glow.example/x")]);
    const r = gapList({ answers: [old, failed, unsafe, orphan], mentions: [], entities, prompts, ownedHosts: [], ...opts });
    expect(r.answers).toBe(2);
    expect(r.counts).toEqual({ owned: 0, earned: 0, competitor: 2 });
    expect(JSON.stringify(r)).not.toMatch(/javascript|evil/);
    expect(r.gaps.map((g) => g.promptText)).toEqual(["gentle serum for sensitive skin"]);
  });

  it("sorts gaps by gap answers, keeps the prompt's own tags and carries no ids", () => {
    const a = [answer("prm_a", [cite("https://glow.example/1")]), answer("prm_a", [cite("https://glow.example/2")]), answer("prm_b", [cite("https://shine.example/1")])];
    const r = gapList({ answers: a, mentions: [], entities, prompts, ownedHosts: [], ...opts });
    expect(r.gaps.map((g) => [g.promptText, g.gapAnswers, g.tags])).toEqual([["best vitamin c serum", 2, ["compare"]], ["gentle serum for sensitive skin", 1, []]]);
    expect(JSON.stringify(r)).not.toMatch(/ans_|ent_|prm_|vrun_/);
  });

  it("caps the lists", () => {
    const many = Array.from({ length: 30 }, (_, i) => cite(`https://site${i}.example/p`, undefined, i));
    const r = gapList({ answers: [answer("prm_a", [...many, cite("https://glow.example/x", undefined, 30)])], mentions: [], entities, prompts, ownedHosts: [], ...opts, maxSources: 5 });
    expect(r.sources).toHaveLength(5);
    expect(r.gaps[0]!.sources.length).toBeLessThanOrEqual(8);
    const r2 = gapList({ answers: [answer("prm_a", [cite("https://glow.example/x")]), answer("prm_b", [cite("https://glow.example/x")])], mentions: [], entities, prompts, ownedHosts: [], ...opts, maxGaps: 1 });
    expect(r2.gaps).toHaveLength(1);
    expect(r2.gapQuestions).toBe(2);
  });
});
