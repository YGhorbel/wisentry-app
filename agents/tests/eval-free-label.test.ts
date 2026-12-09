// #205 (A5): live evals may run on free models for the alpha. Every result from a free model carries the label, in stored output,
// in printed output and anywhere it is shown. Pure checks, no model calls.
import { describe, expect, it } from "vitest";
import {
  assertNoBedrockInFreeMode,
  EvalProvenanceSchema,
  evalProvenance,
  FREE_EVAL_LABEL,
  isFreeEvalModel,
  provenanceLine,
  startEvalRun,
  withProvenance,
} from "../src/evals/free-label";

const FREE = { MODEL_PROVIDER_MODE: "free" };
const GROQ = "groq/openai/gpt-oss-20b";
const OR_FREE = "openrouter/recursive/flint-v1.0:free";
const BEDROCK = "bedrock/qwen.qwen3-next-80b-a3b";

describe("FREE_EVAL_LABEL", () => {
  it("is the founder's exact wording", () => {
    expect(FREE_EVAL_LABEL).toBe("free model, not comparable to Bedrock");
  });
});

describe("isFreeEvalModel", () => {
  it("is true for allowlisted free ids", () => {
    expect(isFreeEvalModel(GROQ)).toBe(true);
    expect(isFreeEvalModel(OR_FREE)).toBe(true);
  });
  it("is false for Bedrock, bare Bedrock ids, paid OpenRouter, dead and local ids", () => {
    expect(isFreeEvalModel(BEDROCK)).toBe(false);
    expect(isFreeEvalModel("moonshotai.kimi-k2.5")).toBe(false);
    expect(isFreeEvalModel("openrouter/anthropic/claude-x")).toBe(false);
    expect(isFreeEvalModel("openrouter/thinkingmachines/inkling-2-small:free")).toBe(false);
    expect(isFreeEvalModel("laya/local")).toBe(false);
  });
});

describe("evalProvenance", () => {
  it("records each model and whether it is free, with the label when any model is free", () => {
    const p = evalProvenance([GROQ, BEDROCK]);
    expect(p).toEqual({ models: [{ id: GROQ, free: true }, { id: BEDROCK, free: false }], free: true, label: FREE_EVAL_LABEL });
  });
  it("has no label when every model is on Bedrock", () => {
    expect(evalProvenance([BEDROCK])).toEqual({ models: [{ id: BEDROCK, free: false }], free: false, label: null });
  });
  it("de-duplicates ids", () => {
    expect(evalProvenance([GROQ, GROQ]).models).toEqual([{ id: GROQ, free: true }]);
  });
});

describe("EvalProvenanceSchema", () => {
  it("refuses a free result without the label", () => {
    expect(EvalProvenanceSchema.safeParse({ models: [{ id: GROQ, free: true }], free: true, label: null }).success).toBe(false);
    expect(EvalProvenanceSchema.safeParse({ models: [{ id: GROQ, free: true }], free: true, label: "free model" }).success).toBe(false);
  });
  it("refuses a result that says not free while a model is free", () => {
    expect(EvalProvenanceSchema.safeParse({ models: [{ id: GROQ, free: true }], free: false, label: null }).success).toBe(false);
  });
  it("refuses the label on a Bedrock-only result", () => {
    expect(EvalProvenanceSchema.safeParse({ models: [{ id: BEDROCK, free: false }], free: false, label: FREE_EVAL_LABEL }).success).toBe(false);
  });
  it("accepts what evalProvenance builds", () => {
    expect(EvalProvenanceSchema.parse(evalProvenance([GROQ]))).toEqual(evalProvenance([GROQ]));
  });
});

describe("provenanceLine", () => {
  it("starts with the label for a free result and names the models", () => {
    const line = provenanceLine(evalProvenance([GROQ]));
    expect(line.startsWith(`[${FREE_EVAL_LABEL}]`)).toBe(true);
    expect(line).toContain(GROQ);
  });
  it("has no label for a Bedrock result", () => {
    expect(provenanceLine(evalProvenance([BEDROCK]))).not.toContain(FREE_EVAL_LABEL);
  });
  it("refuses a free provenance that lost its label", () => {
    expect(() => provenanceLine({ models: [{ id: GROQ, free: true }], free: true, label: null } as never)).toThrow();
  });
});

describe("withProvenance", () => {
  it("stamps the stored report with the provenance and the label at the top", () => {
    const out = withProvenance({ score: 1 }, evalProvenance([OR_FREE]));
    expect(out.provenance.label).toBe(FREE_EVAL_LABEL);
    expect(out.label).toBe(FREE_EVAL_LABEL);
    expect(out.score).toBe(1);
    expect(JSON.stringify(out)).toContain(FREE_EVAL_LABEL);
  });
  it("sets label null on a Bedrock report", () => {
    expect(withProvenance({ score: 1 }, evalProvenance([BEDROCK])).label).toBeNull();
  });
});

describe("assertNoBedrockInFreeMode", () => {
  it("refuses a Bedrock model while free mode is on", () => {
    expect(() => assertNoBedrockInFreeMode([GROQ, BEDROCK], FREE)).toThrow(/free mode/);
  });
  it("allows free models in free mode", () => {
    expect(() => assertNoBedrockInFreeMode([GROQ, OR_FREE], FREE)).not.toThrow();
  });
  it("does nothing in Bedrock mode", () => {
    expect(() => assertNoBedrockInFreeMode([BEDROCK], {})).not.toThrow();
  });
});

describe("startEvalRun", () => {
  it("returns the labelled provenance and print line for a free run", () => {
    const r = startEvalRun([GROQ, GROQ], FREE);
    expect(r.provenance).toEqual({ models: [{ id: GROQ, free: true }], free: true, label: FREE_EVAL_LABEL });
    expect(r.line).toBe(`[${FREE_EVAL_LABEL}] models: ${GROQ} (free)`);
  });
  it("refuses Bedrock in free mode before building anything", () => {
    expect(() => startEvalRun([GROQ, BEDROCK], FREE)).toThrow(/refuses Bedrock model/);
  });
  it("gives an unlabelled line for a Bedrock run outside free mode", () => {
    expect(startEvalRun([BEDROCK], {}).line).toBe(`models: ${BEDROCK}`);
  });
});
