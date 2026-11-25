// Step 10a (R4, AC5, AC6): neither judge may share a family with the Verifier, in either mode, and the Verifier's chain shares no id or family
// with any other free chain. Pure env checks: no model, no network.
import { describe, expect, it } from "vitest";
import { FREE_CHAINS, type FreeSlot } from "../src/free-models";
import { assertEvalJudgeIndependent, assertFreeChainsIndependent, assertJudgeIndependent, familyOf } from "../src/models";

const QWEN = "groq/qwen/qwen3.8-27b";
// Writers on gpt-oss and the Verifier on Qwen, so the only clash a judge can have below is with the Verifier.
const FREE = { MODEL_PROVIDER_MODE: "free", GROQ_API_KEY: "g", MODEL_CHEAP: "groq/openai/gpt-oss-20b", MODEL_MID: "groq/openai/gpt-oss-120b", MODEL_VERIFIER: QWEN };

describe("the judges are independent of the Verifier", () => {
  it("free mode: a judge on the Verifier's family fails, naming the Verifier", () => {
    expect(() => assertJudgeIndependent({ ...FREE, MODEL_JUDGE: QWEN })).toThrow(/Verifier shares "alibaba-qwen"/);
    expect(() => assertFreeChainsIndependent({ ...FREE, MODEL_JUDGE: QWEN })).toThrow(/judge chain shares the model family "alibaba-qwen" with the verifier chain/);
  });

  it("free mode: an eval judge on the Verifier's family fails, naming the Verifier", () => {
    expect(() => assertEvalJudgeIndependent({ ...FREE, MODEL_EVAL_JUDGE: QWEN })).toThrow(/eval judge must use a different model family than the Verifier \("alibaba-qwen"\)/);
  });

  it("bedrock mode: the same two rules hold", () => {
    expect(() => assertJudgeIndependent({ MODEL_VERIFIER: "bedrock/deepseek.v3.2", MODEL_JUDGE: "bedrock/deepseek.v3.2" })).toThrow(/Verifier shares "deepseek"/);
    expect(() => assertEvalJudgeIndependent({ MODEL_EVAL_JUDGE: "bedrock/mistral.mistral-large-3-675b-instruct" })).toThrow(/than the Verifier \("mistral"\)/);
  });

  it("the Bedrock defaults still pass", () => {
    expect(() => assertJudgeIndependent({})).not.toThrow();
    expect(() => assertEvalJudgeIndependent({})).not.toThrow();
  });

  it("a judge on another family passes", () => {
    expect(() => assertJudgeIndependent({ ...FREE, MODEL_JUDGE: "openrouter/nvidia/nemotron-3.5-lightning:free" })).not.toThrow();
    expect(() => assertEvalJudgeIndependent({ ...FREE, MODEL_EVAL_JUDGE: "openrouter/recursive/flint-v1.0:free" })).not.toThrow();
  });
});

describe("the Verifier's chain is its own", () => {
  const others: FreeSlot[] = ["cheap", "mid", "strong", "judge", "evalJudge"];
  for (const slot of others) {
    it(`no Verifier id or family is in the ${slot} chain`, () => {
      const fams = new Set(FREE_CHAINS.verifier.map(familyOf));
      for (const id of FREE_CHAINS[slot]) {
        expect(FREE_CHAINS.verifier).not.toContain(id);
        expect(fams.has(familyOf(id)), `${slot} member ${id}`).toBe(false);
      }
    });
  }
});
