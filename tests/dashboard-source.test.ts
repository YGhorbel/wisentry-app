import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ANSWERS, citationTrend } from "@/lib/dashboard/content";
import { MODELS, TEST_ENGINES, snapshot, type ModelFilter, type RangeDays } from "@/lib/dashboard/data";
import { parseModel, parseRange } from "@/lib/dashboard/source/params";
import { sampleSource } from "@/lib/dashboard/source/sample";
import { shareOfVoiceEntries } from "@/lib/dashboard/share-of-voice";
import { promptVisibilityRows, visibilityTotals } from "@/lib/dashboard/visibility";
import { ENGINES } from "../agents/src/visibility/engines";

const RANGES: RangeDays[] = [7, 30, 90];
const MODEL_FILTERS: ModelFilter[] = ["all", ...MODELS.map((m) => m.id)];
const q = (range: RangeDays, model: ModelFilter) => ({ projectId: "dev-project", range, model });

describe("sampleSource", () => {
  for (const range of RANGES) {
    for (const model of MODEL_FILTERS) {
      it(`mentions equals the direct functions for ${range}d / ${model}`, async () => {
        const r = await sampleSource.mentions(q(range, model));
        if (r.status !== "ok") throw new Error("expected ok");
        const rows = promptVisibilityRows(range, model);
        const share = shareOfVoiceEntries(range, model);
        expect(r.data.snapshot).toEqual(snapshot(range, model));
        expect(r.data.promptRows).toEqual(rows);
        expect(r.data.totals).toEqual(visibilityTotals(range, rows));
        expect(r.data.share).toEqual({ entries: share.entries, total: share.total });
        expect(r.isSample).toBe(true);
        expect(r.mode).toBe("sample");
      });
    }
  }

  it("answers filters by model and caps at limit", async () => {
    const all = await sampleSource.answers({ ...q(30, "all"), limit: 2 });
    if (all.status !== "ok") throw new Error("expected ok");
    expect(all.data.answers).toEqual(ANSWERS.slice(0, 2));
    const chat = await sampleSource.answers({ ...q(30, "chatgpt"), limit: 100 });
    if (chat.status !== "ok") throw new Error("expected ok");
    expect(chat.data.answers.length).toBeGreaterThan(0);
    expect(chat.data.answers.every((a) => a.model === "chatgpt")).toBe(true);
    expect(chat.data.answers).toEqual(ANSWERS.filter((a) => a.model === "chatgpt"));
  });

  it("sources follows the range", async () => {
    const r = await sampleSource.sources(q(7, "all"));
    if (r.status !== "ok") throw new Error("expected ok");
    expect(r.data.trend).toEqual(citationTrend(7));
    expect(r.data.trend).toHaveLength(7);
  });

  it("every section returns a sample result", async () => {
    const results = await Promise.all([
      sampleSource.core("dev-project"),
      sampleSource.mentions(q(30, "all")),
      sampleSource.answers({ ...q(30, "all"), limit: 5 }),
      sampleSource.sources(q(30, "all")),
      sampleSource.searches(q(30, "all")),
      sampleSource.seo(q(30, "all")),
      sampleSource.settings("dev-project"),
    ]);
    for (const r of results) {
      expect(r.status).toBe("ok");
      if (r.status === "ok") expect(r.isSample).toBe(true);
    }
  });

  it("settings carries prompts and tags", async () => {
    const r = await sampleSource.settings("dev-project");
    if (r.status !== "ok") throw new Error("expected ok");
    expect(r.data.prompts.length).toBeGreaterThan(0);
    expect(r.data.tags.length).toBeGreaterThan(0);
  });
});

describe("params", () => {
  it("parseRange follows the shell rules", () => {
    expect(parseRange("7")).toBe(7);
    expect(parseRange("90")).toBe(90);
    expect(parseRange("30")).toBe(30);
    expect(parseRange("x")).toBe(30);
    expect(parseRange(undefined)).toBe(30);
    expect(parseRange(["7", "90"])).toBe(7);
  });
  it("parseModel accepts known ids and falls back to all", () => {
    expect(parseModel("claude")).toBe("claude");
    expect(parseModel("all")).toBe("all");
    expect(parseModel("gpt")).toBe("all");
    expect(parseModel(undefined)).toBe("all");
    expect(parseModel(["gemini"])).toBe("gemini");
  });
});

describe("MODELS", () => {
  // The shown models and the test engines together mirror the agents registry. The test engine stays in TEST_ENGINES, out of MODELS,
  // so it is never a model filter (tests/dashboard-engines.test.ts checks the ids).
  const pick = (e: { id: string; label: string; terms: string }) => ({ id: e.id, label: e.label, terms: e.terms });
  const testIds = new Set<string>(TEST_ENGINES.map((e) => e.id));

  it("lists the shown engines with the labels and terms of the agents engine registry, in its order", () => {
    expect(MODELS.map(pick)).toEqual(ENGINES.filter((e) => !testIds.has(e.id)).map(pick));
  });

  it("lists the test engines with the labels and terms of the agents engine registry", () => {
    expect(TEST_ENGINES.map(pick)).toEqual(ENGINES.filter((e) => testIds.has(e.id)).map(pick));
  });

  it("marks gemini-ungrounded as the internal-only test engine with no web search, outside the shown models", () => {
    expect(TEST_ENGINES.find((e) => e.id === "gemini-ungrounded")).toEqual({ id: "gemini-ungrounded", label: "Gemini (test engine, no web search)", terms: "internal_test_only" });
    expect(MODELS.map((m) => m.id)).not.toContain("gemini-ungrounded");
  });
});

describe("types.ts", () => {
  it("imports nothing server-only", () => {
    const src = readFileSync("src/lib/dashboard/source/types.ts", "utf8");
    expect(src).not.toMatch(/server-only|@\/server|node:/);
    expect(src.split("\n").filter((l) => l.startsWith("import ")).every((l) => l.startsWith("import type"))).toBe(true);
  });
});
