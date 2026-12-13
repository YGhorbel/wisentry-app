import { describe, expect, it } from "vitest";
import { isWonLostEngine, wonLost } from "../src/visibility/won-lost";
import type { AnswerRow, Citation, Entity, MentionRow, Prompt } from "../src/visibility/types";

const P = "proj1";
const ent = (kind: Entity["kind"], name: string, domains: string[], enabled = true): Entity => ({ id: `ent_${name}`, projectId: P, kind, name, domains, aliases: [], entityKey: domains[0] ?? name, source: "user", enabled });
const LUMEN = ent("brand", "Lumen", ["lumen.example"]);
const HALO = ent("competitor", "Halo", ["halo.example"]);
const FIELD = ent("competitor", "Fieldnote", ["fieldnote.example"]);
const OFF = ent("competitor", "Offbeat", ["offbeat.example"], false);
const ENTITIES = [LUMEN, HALO, FIELD, OFF];
const prompt = (id: string, text: string, enabled = true): Prompt => ({ id, projectId: P, text, textHash: id, tags: [], systemTags: [], source: "user", enabled });
const PROMPTS = [prompt("p1", "best serum"), prompt("p2", "lumen vs halo"), prompt("p3", "cheap serum"), prompt("p4", "paused question", false)];
const cite = (url: string, index = 0, title?: string): Citation => ({ url, title, domain: new URL(url).host, index });
const ans = (id: string, day: string, promptId: string, over: Partial<AnswerRow> = {}): AnswerRow => ({
  id, projectId: P, runId: "r", promptId, engineId: "chatgpt", surface: "api", modelVersion: "m", jobKey: id, askedAt: new Date(`${day}T10:00:00Z`), day,
  status: "ok", text: `answer ${id}`, textHash: "h", citations: [], sources: [], searchQueries: [], inputTokens: 1, outputTokens: 1, costUsd: 0, judgeStatus: "judged", judgeVersion: "j1", ...over,
});
const named = (answerId: string, ...entities: Entity[]): MentionRow[] => entities.map((e) => ({ projectId: P, answerId, entityId: e.id, judgeVersion: "j1", verdict: "neutral", mentioned: true, judgeKind: "llm", judgeModel: "fake" }));

const today = "2026-11-10"; // window 2026-11-04 .. 2026-11-10; previous 2026-10-28 .. 2026-11-03
const opts = { today, rangeDays: 7 };

describe("wonLost", () => {
  // p1: lost now (Halo named, brand not), brand was named last time -> stopped; Fieldnote started.
  // p2: won now (brand named), brand not named last time -> started; Halo stopped.
  // p3: none (nobody named), no earlier answer -> first.
  const answers = [
    ans("A1", "2026-11-10", "p1", { text: "Halo and Fieldnote lead the list.", citations: [cite("https://byrdie.com/best", 0, "Best serums")] }),
    ans("A0", "2026-11-05", "p1", { text: "Lumen is a solid pick." }),
    ans("B1", "2026-11-09", "p2", { citations: [cite("https://lumen.example/a", 0)] }),
    ans("B0", "2026-11-02", "p2"),
    ans("C1", "2026-11-08", "p3"),
  ];
  const mentions = [...named("A1", HALO, FIELD), ...named("A0", LUMEN), ...named("B0", HALO)];
  const r = wonLost(answers, mentions, ENTITIES, PROMPTS, opts);

  it("says per question and engine whether the brand won, lost or neither, and what changed since the previous answer", () => {
    const p1 = r.rows.find((x) => x.promptId === "p1");
    expect(p1).toMatchObject({ promptText: "best serum", engineId: "chatgpt", outcome: "lost", brandNamed: false, brandChange: "stopped", competitorsNamed: ["Fieldnote", "Halo"], competitorsStarted: ["Fieldnote", "Halo"], competitorsStopped: [] });
    expect(p1?.previous).toEqual({ answerId: "A0", askedAt: "2026-11-05T10:00:00.000Z" });
    const p2 = r.rows.find((x) => x.promptId === "p2");
    expect(p2).toMatchObject({ outcome: "won", brandNamed: true, brandChange: "started", competitorsNamed: [], competitorsStarted: [], competitorsStopped: ["Halo"] });
    const p3 = r.rows.find((x) => x.promptId === "p3");
    expect(p3).toMatchObject({ outcome: "none", brandNamed: false, brandChange: "first", competitorsNamed: [], previous: null });
  });

  it("counts a cited brand domain as naming the brand", () => {
    expect(r.rows.find((x) => x.promptId === "p2")?.brandNamed).toBe(true); // B1 has no mention row, only a lumen.example citation
  });

  it("carries the answer as evidence: id, time, the API surface, a short snippet and the citation URLs", () => {
    const p1 = r.rows.find((x) => x.promptId === "p1");
    expect(p1?.evidence).toEqual({ answerId: "A1", askedAt: "2026-11-10T10:00:00.000Z", surface: "api", snippet: "Halo and Fieldnote lead the list.", citations: [{ url: "https://byrdie.com/best", title: "Best serums", domain: "byrdie.com" }] });
    expect(r.rows.find((x) => x.promptId === "p2")?.evidence.citations).toEqual([{ url: "https://lumen.example/a", title: "lumen.example", domain: "lumen.example" }]);
    const long = wonLost([ans("L", today, "p1", { text: "x".repeat(900) })], [], ENTITIES, PROMPTS, opts);
    expect(long.rows[0].evidence.snippet.length).toBeLessThanOrEqual(280);
  });

  it("lists changed rows first, then newest, and totals the outcomes", () => {
    expect(r.rows.map((x) => x.promptId)).toEqual(["p1", "p2", "p3"]);
    expect(r.totals).toEqual({ questions: 3, won: 1, lost: 1, none: 1, brandStarted: 1, brandStopped: 1 });
    expect(wonLost(answers, mentions, ENTITIES, PROMPTS, { ...opts, limit: 1 }).rows).toHaveLength(1);
  });

  it("uses only the latest answer per question and engine as the current one", () => {
    const two = [ans("N", "2026-11-10", "p1"), ans("O", "2026-11-06", "p1")];
    const w = wonLost(two, named("O", LUMEN), ENTITIES, PROMPTS, opts);
    expect(w.rows).toHaveLength(1);
    expect(w.rows[0]).toMatchObject({ evidence: { answerId: "N" }, previous: { answerId: "O" }, brandChange: "stopped" });
  });

  it("keeps engines apart: the same question on two engines is two rows", () => {
    const w = wonLost([ans("X", today, "p1"), ans("Y", today, "p1", { engineId: "claude" })], [], ENTITIES, PROMPTS, opts);
    expect(w.rows.map((x) => x.engineId).sort()).toEqual(["chatgpt", "claude"]);
  });

  it("ignores mentions from an older judge version", () => {
    const w = wonLost([ans("V", today, "p1", { judgeVersion: "j2" })], named("V", LUMEN), ENTITIES, PROMPTS, opts);
    expect(w.rows[0].brandNamed).toBe(false);
  });

  it("leaves out Gemini, blocked and unknown engines, scraped and unjudged answers, failed runs and paused questions", () => {
    const out = [
      ans("G", today, "p1", { engineId: "gemini" }),
      ans("O", today, "p1", { engineId: "google-ai-overview" }),
      ans("U", today, "p1", { engineId: "mystery-engine" }),
      ans("S", today, "p1", { surface: "scraped" }),
      ans("J", today, "p1", { judgeStatus: "pending", judgeVersion: undefined }),
      ans("F", today, "p1", { status: "failed" }),
      ans("Q", today, "p4"),
      ans("E", "2026-10-01", "p1"), // before both windows
    ];
    const w = wonLost(out, out.flatMap((a) => named(a.id, LUMEN)), ENTITIES, PROMPTS, opts);
    expect(w.rows).toEqual([]);
    expect(w.totals).toEqual({ questions: 0, won: 0, lost: 0, none: 0, brandStarted: 0, brandStopped: 0 });
  });

  it("does not count disabled competitors", () => {
    const w = wonLost([ans("D", today, "p1", { citations: [cite("https://offbeat.example/x")] })], named("D", OFF), ENTITIES, PROMPTS, opts);
    expect(w.rows[0]).toMatchObject({ outcome: "none", competitorsNamed: [] });
  });

  it("filters to one engine when asked", () => {
    const w = wonLost([ans("X", today, "p1"), ans("Y", today, "p1", { engineId: "claude" })], [], ENTITIES, PROMPTS, { ...opts, engineId: "claude" });
    expect(w.rows.map((x) => x.engineId)).toEqual(["claude"]);
    expect(wonLost([ans("G", today, "p1", { engineId: "gemini" })], [], ENTITIES, PROMPTS, { ...opts, engineId: "gemini" }).rows).toEqual([]);
  });

  it("leaves out gemini-ungrounded, a filler test engine with no web search, even when asked for it by name", () => {
    expect(isWonLostEngine("gemini-ungrounded")).toBe(false);
    const a = [ans("T", today, "p1", { engineId: "gemini-ungrounded" })];
    expect(wonLost(a, named("T", LUMEN), ENTITIES, PROMPTS, opts)).toEqual({ rows: [], totals: { questions: 0, won: 0, lost: 0, none: 0, brandStarted: 0, brandStopped: 0 } });
    expect(wonLost(a, named("T", LUMEN), ENTITIES, PROMPTS, { ...opts, engineId: "gemini-ungrounded" }).rows).toEqual([]);
  });
});
