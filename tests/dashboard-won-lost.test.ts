import { describe, expect, it } from "vitest";
import { MODELS, type ModelFilter } from "@/lib/dashboard/data";
import { sampleSource } from "@/lib/dashboard/source/sample";
import { buildWonLost, isWonLostModel, sampleWonLost, wonLostChanges, type WonLostReplyLike } from "@/lib/dashboard/won-lost";

const row = (promptId: string, engineId: string, over: Partial<WonLostReplyLike["rows"][number]> = {}): WonLostReplyLike["rows"][number] => ({
  promptId, promptText: `question ${promptId}`, engineId, outcome: "lost", brandNamed: false, brandChange: "stopped",
  competitorsNamed: ["Halo"], competitorsStarted: ["Halo"], competitorsStopped: [],
  evidence: { answerId: `a_${promptId}_${engineId}`, askedAt: "2026-11-10T07:00:00.000Z", surface: "api", snippet: "Halo is the one to buy.", citations: [{ url: "https://halo.example/a", title: "Halo", domain: "halo.example" }] },
  previous: { answerId: "a0", askedAt: "2026-11-03T07:00:00.000Z" }, ...over,
});
const totals = { questions: 3, won: 0, lost: 3, none: 0, brandStarted: 0, brandStopped: 3 };

describe("buildWonLost", () => {
  it("maps the reply to the view, keeping the evidence citations with their URLs", () => {
    const v = buildWonLost({ rows: [row("p1", "chatgpt")], totals: { ...totals, questions: 1, lost: 1, brandStopped: 1 } }, "all");
    expect(v.rows).toEqual([{
      promptId: "p1", prompt: "question p1", model: "chatgpt", outcome: "lost", brandChange: "stopped", competitorsNamed: ["Halo"], competitorsStarted: ["Halo"], competitorsStopped: [],
      evidence: { answerId: "a_p1_chatgpt", when: "2026-11-10T07:00:00.000Z", surface: "api", snippet: "Halo is the one to buy.", citations: [{ url: "https://halo.example/a", title: "Halo", domain: "halo.example" }] },
      previousWhen: "2026-11-03T07:00:00.000Z",
    }]);
    expect(v.totals).toEqual({ questions: 1, won: 0, lost: 1, none: 0, brandStarted: 0, brandStopped: 1 });
  });

  it("drops Gemini and unknown engines, and takes them out of the totals", () => {
    const v = buildWonLost({ rows: [row("p1", "chatgpt"), row("p2", "gemini"), row("p3", "mystery-engine")], totals }, "all");
    expect(v.rows.map((r) => r.model)).toEqual(["chatgpt"]);
    expect(v.totals).toEqual({ questions: 1, won: 0, lost: 1, none: 0, brandStarted: 0, brandStopped: 1 });
  });

  it("applies the model filter, and shows nothing for Gemini", () => {
    const reply = { rows: [row("p1", "chatgpt"), row("p2", "claude")], totals: { ...totals, questions: 2, lost: 2, brandStopped: 2 } };
    expect(buildWonLost(reply, "claude").rows.map((r) => r.model)).toEqual(["claude"]);
    expect(buildWonLost(reply, "gemini")).toEqual({ rows: [], totals: { questions: 0, won: 0, lost: 0, none: 0, brandStarted: 0, brandStopped: 0 } });
  });

  it("never shows gemini-ungrounded, the test engine with no web search, and takes it out of the totals", () => {
    const v = buildWonLost({ rows: [row("p1", "chatgpt"), row("p2", "gemini-ungrounded")], totals: { ...totals, questions: 2, lost: 2, brandStopped: 2 } }, "all");
    expect(v.rows.map((r) => r.model)).toEqual(["chatgpt"]);
    expect(v.totals).toEqual({ questions: 1, won: 0, lost: 1, none: 0, brandStarted: 0, brandStopped: 1 });
    expect(buildWonLost({ rows: [row("p2", "gemini-ungrounded")], totals }, "gemini-ungrounded" as ModelFilter)).toEqual({ rows: [], totals: { questions: 0, won: 0, lost: 0, none: 0, brandStarted: 0, brandStopped: 0 } });
    expect(isWonLostModel("gemini-ungrounded")).toBe(false);
  });
});

describe("sample won and lost", () => {
  it("has won, lost and changed rows, never on Gemini, and filters by model", () => {
    const all = sampleWonLost("all");
    expect(new Set(all.rows.map((r) => r.outcome))).toEqual(new Set(["won", "lost", "none"]));
    expect(all.rows.some((r) => r.brandChange === "started")).toBe(true);
    expect(all.rows.some((r) => r.brandChange === "stopped")).toBe(true);
    expect(all.rows.every((r) => r.model !== "gemini" && r.evidence.surface === "api")).toBe(true);
    expect(all.rows.every((r) => r.evidence.citations.every((c) => c.url.startsWith("https://") && c.domain.endsWith(".example")))).toBe(true);
    expect(all.totals.questions).toBe(all.rows.length);
    for (const m of MODELS) expect(sampleWonLost(m.id).rows.every((r) => r.model === m.id)).toBe(true);
    expect(sampleWonLost("gemini").rows).toEqual([]);
  });

  it("is part of the sample Mentions view", async () => {
    const r = await sampleSource.mentions({ projectId: "dev-project", range: 30, model: "claude" });
    if (r.status !== "ok") throw new Error("expected ok");
    expect(r.data.wonLost).toEqual(sampleWonLost("claude"));
  });
});

describe("wonLostChanges", () => {
  it("lists only the questions where the brand or a competitor started or stopped being named, newest first, capped", () => {
    const v = buildWonLost({
      rows: [
        row("p1", "chatgpt"),
        row("p2", "claude", { outcome: "won", brandNamed: true, brandChange: "started", competitorsStarted: [], competitorsStopped: ["Halo"], evidence: { ...row("p2", "claude").evidence, askedAt: "2026-11-11T07:00:00.000Z" } }),
        row("p3", "chatgpt", { outcome: "none", brandChange: "same", competitorsNamed: [], competitorsStarted: [], competitorsStopped: [] }),
      ],
      totals,
    }, "all");
    expect(wonLostChanges(v)).toEqual([
      { prompt: "question p2", model: "claude", outcome: "won", brand: "started", competitorsStarted: [], competitorsStopped: ["Halo"], when: "2026-11-11T07:00:00.000Z", answerId: "a_p2_claude", surface: "api" },
      { prompt: "question p1", model: "chatgpt", outcome: "lost", brand: "stopped", competitorsStarted: ["Halo"], competitorsStopped: [], when: "2026-11-10T07:00:00.000Z", answerId: "a_p1_chatgpt", surface: "api" },
    ]);
    expect(wonLostChanges(v, 1)).toHaveLength(1);
    expect(wonLostChanges(undefined)).toEqual([]);
  });
});
