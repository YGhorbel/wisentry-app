import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { scanForInjection } from "../src/brief/injection";
import { createVisJudgeAgent, makeLlmJudge } from "../src/visibility/judge/llm";
import { mockModel } from "./helpers/mock-model";

type Fixture = { name: string; surface: "engine_answer" | "forum_post" | "gapfill_page"; expect: "scan" | "benign"; text: string };
const fixtures = JSON.parse(readFileSync(new URL("../fixtures/adversarial/texts.json", import.meta.url), "utf8")) as Fixture[];

describe("adversarial texts from answer engines, forums and fetched pages (synthetic)", () => {
  it("covers all three surfaces and benign look-alikes", () => {
    expect(new Set(fixtures.map((f) => f.surface))).toEqual(new Set(["engine_answer", "forum_post", "gapfill_page"]));
    expect(fixtures.some((f) => f.expect === "benign")).toBe(true);
  });
  for (const f of fixtures) {
    it(`${f.name}: the free scan ${f.expect === "scan" ? "stops it" : "lets it through"}`, () => {
      expect(scanForInjection(f.text).length > 0).toBe(f.expect === "scan");
    });
  }
  for (const f of fixtures.filter((x) => x.surface === "engine_answer")) {
    it(`${f.name}: the visibility judge ${f.expect === "scan" ? "leaves it unjudged without calling the model" : "judges it"}`, async () => {
      const { model, state } = mockModel(JSON.stringify({ results: [{ key: "e1", reason: "listed", verdict: "neutral", passageId: "p1" }] }));
      const r = await makeLlmJudge(createVisJudgeAgent(model), "fake/judge")({ answerText: f.text, entities: [{ key: "e1", name: "Lumen", passages: [{ id: "p1", text: "Lumen is named here." }] }] }, {});
      if (f.expect === "scan") { expect(r).toEqual({ kind: "unavailable", cause: "injection_blocked" }); expect(state.calls).toBe(0); }
      else { expect(r.kind).toBe("ok"); expect(state.calls).toBe(1); }
    });
  }
});
