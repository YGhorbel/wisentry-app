// Step 10a (R5, AC7): after a fallback, the member that answered is logged with provider, model id and position only. Fake members, no model.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFallbackModel, type AnswerEvent } from "../src/fallback-model";

const err = (o: Record<string, unknown>) => Object.assign(new Error("x"), o);
type Call = (o: unknown) => Promise<unknown>;
type Fake = { doGenerate: Call; doStream: Call };
const ok = (id: string): Fake => ({ doGenerate: async () => ({ from: id }), doStream: async () => ({ from: id }) });
const bad = (status: number): Fake => ({ doGenerate: async () => { throw err({ statusCode: status }); }, doStream: async () => { throw err({ statusCode: status }); } });
const CANARY = "canary-idea-text-7f3a";
const PROMPT = { prompt: [{ role: "user", content: [{ type: "text", text: CANARY }] }] };

const chain = (fakes: Array<[string, Fake]>, onAnswer?: (e: AnswerEvent) => void) =>
  createFallbackModel(fakes.map(([id, model]) => ({ id, model })), () => {}, { streamStartMs: 50, generateMs: 50, ...(onAnswer ? { onAnswer } : {}) }) as unknown as Fake;

afterEach(() => { vi.restoreAllMocks(); });

describe("which member answered", () => {
  it("a head success reports position 0, once, and the default log stays silent", async () => {
    const seen: AnswerEvent[] = [];
    await chain([["groq/openai/gpt-oss-20b", ok("a")], ["groq/openai/gpt-oss-120b", ok("b")]], (e) => seen.push(e)).doGenerate(PROMPT);
    expect(seen).toEqual([{ provider: "groq", model: "openai/gpt-oss-20b", position: 0 }]);

    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    await chain([["groq/openai/gpt-oss-20b", ok("a")]]).doGenerate(PROMPT);
    expect(info).not.toHaveBeenCalled();
  });

  it("the head fails with a 429 and member 2 answers: one model answered line with position 1", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const out = await chain([["groq/openai/gpt-oss-20b", bad(429)], ["openrouter/liquid/lfm-3-1.7b:free", ok("b")]]).doGenerate(PROMPT);
    expect(out).toEqual({ from: "b" });
    expect(info).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(info.mock.calls[0][0]))).toEqual({ msg: "model answered", provider: "openrouter", model: "liquid/lfm-3-1.7b:free", position: 1 });
  });

  it("a stream that starts on member 3 logs once, at stream start", async () => {
    const seen: AnswerEvent[] = [];
    let started = false;
    const late: Fake = { doGenerate: async () => ({}), doStream: async () => { started = true; return { stream: "s" }; } };
    const m = chain([["a/x", bad(503)], ["b/y", bad(404)], ["c/z", late]], (e) => { expect(started).toBe(true); seen.push(e); });
    expect(await m.doStream(PROMPT)).toEqual({ stream: "s" });
    expect(seen).toEqual([{ provider: "c", model: "z", position: 2 }]);
  });

  it("nothing is reported when every member fails, and a non-fallback error reports nothing", async () => {
    const seen: AnswerEvent[] = [];
    await expect(chain([["a/x", bad(429)], ["b/y", bad(500)]], (e) => seen.push(e)).doGenerate(PROMPT)).rejects.toMatchObject({ statusCode: 500 });
    await expect(chain([["a/x", bad(400)], ["b/y", ok("b")]], (e) => seen.push(e)).doGenerate(PROMPT)).rejects.toMatchObject({ statusCode: 400 });
    expect(seen).toEqual([]);
  });

  it("the logged line has only msg, provider, model and position: no prompt or reply text", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const echo: Fake = { doGenerate: async (o) => ({ text: JSON.stringify(o) }), doStream: async (o) => ({ text: JSON.stringify(o) }) };
    await chain([["a/x", bad(429)], ["b/y", echo]]).doGenerate(PROMPT);
    await chain([["a/x", bad(429)], ["b/y", echo]]).doStream(PROMPT);
    expect(info).toHaveBeenCalledTimes(2);
    for (const [line] of info.mock.calls) {
      expect(Object.keys(JSON.parse(String(line))).sort()).toEqual(["model", "msg", "position", "provider"]);
      expect(String(line)).not.toContain(CANARY);
    }
  });
});
