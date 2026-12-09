import { describe, expect, it, vi } from "vitest";
import { buildRegistry } from "../src/registry";
import { CLASS_PACKS, entriesFor } from "../src/registry/classes";
import type { BusinessClass } from "../src/registry/classes/schema";
import { findEngine } from "../src/visibility/engines";
import { buildTargets } from "../src/visibility/targets";
import { isWonLostEngine, wonLost } from "../src/visibility/won-lost";
import type { AnswerRow, Entity, MentionRow, Prompt } from "../src/visibility/types";

/**
 * PR #230 open item: `gemini-ungrounded` is an internal_test_only test engine with no web search and no citations, so it never feeds
 * won-lost ("What changed this week"), in any class. No model, no network: fake fetch, a registry file reader that throws.
 */
const P = "proj1";
const LUMEN: Entity = { id: "ent_lumen", projectId: P, kind: "brand", name: "Lumen", domains: ["lumen.example"], aliases: [], entityKey: "lumen", source: "user", enabled: true };
const PROMPT: Prompt = { id: "p1", projectId: P, text: "best serum", textHash: "p1", tags: [], systemTags: [], source: "user", enabled: true };
const today = "2026-11-10";
const ans = (id: string, engineId: string): AnswerRow => ({
  id, projectId: P, runId: "r", promptId: "p1", engineId, surface: "api", modelVersion: "m", jobKey: id, askedAt: new Date(`${today}T10:00:00Z`), day: today,
  status: "ok", text: `Lumen is named by ${id}.`, textHash: "h", citations: [], sources: [], searchQueries: [], inputTokens: 1, outputTokens: 1, costUsd: 0, judgeStatus: "judged", judgeVersion: "j1",
});
const named = (answerId: string): MentionRow => ({ projectId: P, answerId, entityId: LUMEN.id, judgeVersion: "j1", verdict: "neutral", mentioned: true, judgeKind: "llm", judgeModel: "fake" });
const opts = { today, rangeDays: 7 };

describe("won-lost and the gemini-ungrounded test engine", () => {
  it("is not a won-lost engine, while the API engines with web search still are", () => {
    expect(findEngine("gemini-ungrounded")?.terms).toBe("internal_test_only"); // stays a test engine; this change sets no provider to ok
    expect(isWonLostEngine("gemini-ungrounded")).toBe(false);
    for (const id of ["chatgpt", "claude", "perplexity"]) expect(isWonLostEngine(id), id).toBe(true);
  });

  it("drops its answers from the rows and the totals, even when the brand is named, and when asked for that engine alone", () => {
    const r = wonLost([ans("A", "chatgpt"), ans("G", "gemini-ungrounded")], [named("A"), named("G")], [LUMEN], [PROMPT], opts);
    expect(r.rows.map((x) => x.engineId)).toEqual(["chatgpt"]);
    expect(r.totals).toMatchObject({ questions: 1, won: 1 });
    expect(wonLost([ans("G", "gemini-ungrounded")], [named("G")], [LUMEN], [PROMPT], { ...opts, engineId: "gemini-ungrounded" }).rows).toEqual([]);
  });
});

describe.each(["b2c", "b2b", "b2b2c"] as const satisfies readonly BusinessClass[])("class %s", (cls) => {
  const pack = CLASS_PACKS[cls];
  const registry = buildRegistry({ readFile: () => { throw new Error("no file"); } });
  const engineOf = new Map(buildTargets({}, vi.fn() as never).map((t) => [t.id, t.engineId]));
  /** The engines an internal test run of this class may ask: its allowed answer-engine entries, mapped to their engine ids. */
  const asked = entriesFor(registry, cls, "internal_test").filter((e) => e.kind === "answer_engine").map((e) => engineOf.get(e.id)!);

  it("shows won-lost and may run gemini-ungrounded in internal tests", () => {
    expect(pack.widgets.show).toContain("won-lost");
    expect(asked).toContain("gemini-ungrounded");
  });

  it("never feeds gemini-ungrounded answers into won-lost", () => {
    const answers = asked.map((engineId) => ans(`ans_${engineId}`, engineId));
    const r = wonLost(answers, answers.map((a) => named(a.id)), [LUMEN], [PROMPT], opts);
    expect(r.rows.map((x) => x.engineId)).not.toContain("gemini-ungrounded");
    expect(r.rows.map((x) => x.engineId)).toContain("chatgpt");
    expect(r.totals.questions).toBe(asked.filter((id) => id !== "gemini-ungrounded").length);
  });
});
