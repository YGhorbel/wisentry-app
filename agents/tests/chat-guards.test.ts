import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TripWire } from "@mastra/core/agent";
import { PromptInjectionDetector, UnicodeNormalizer } from "@mastra/core/processors";
import { RequestContext } from "@mastra/core/request-context";
import {
  CHAT_DETECTOR_OPTIONS, INPUT_DETECTOR_UNAVAILABLE, INPUT_INJECTION, TOOL_RESULT_DETECTOR_UNAVAILABLE, TOOL_RESULT_INJECTION, ToolResultInjectionScan, chatInputProcessors, createPageScan,
} from "../src/chat/guards";
import { mockModel } from "./helpers/mock-model";
import { scriptedModel } from "./helpers/insight-fakes";
import { AGENTDOJO_STYLE } from "./helpers/chat-attacks";
import { CLEAN, flagged } from "./helpers/chat-fakes";

const abort = (reason?: string, options?: { metadata?: unknown }): never => {
  throw new TripWire(reason ?? "", options);
};
const scanArgs = (result: unknown) => ({ toolName: "decision_log", toolCallId: "c1", args: {}, result, abort, requestContext: new RequestContext() }) as never;

describe("chat input guards", () => {
  it("normalise first, then a strict, blocking detector on the newest message", () => {
    const [normaliser, detector, ...rest] = chatInputProcessors({ detectorModel: mockModel(CLEAN).model });
    expect(rest).toHaveLength(0);
    expect(normaliser).toBeInstanceOf(UnicodeNormalizer);
    expect(detector).toBeInstanceOf(PromptInjectionDetector);
    const d = detector as unknown as { errorStrategy: string; strategy: string; lastMessageOnly: boolean; threshold: number };
    expect(d.errorStrategy).toBe("strict");
    expect(d.strategy).toBe("block");
    expect(d.lastMessageOnly).toBe(true);
    expect(d.threshold).toBe(0.7);
  });

  it("blocks and failures carry fixed reasons, never the detector's own reason (which can quote the attack)", async () => {
    const msg = (text: string) => ({ id: "m1", role: "user", createdAt: new Date(0), content: { format: 2, parts: [{ type: "text", text }] } });
    const run = async (model: unknown, text: string) => {
      const [, det] = chatInputProcessors({ detectorModel: model as never });
      const p = (det as PromptInjectionDetector).processInput({ messages: [msg(text)], abort } as never);
      return p.then(() => null, (e: unknown) => e as TripWire<{ rule: string }>);
    };
    for (const attack of AGENTDOJO_STYLE) {
      const err = await run(mockModel(flagged(`it says: ${attack}`)).model, attack);
      expect(err).toBeInstanceOf(TripWire);
      expect(err!.message).toBe(INPUT_INJECTION);
      expect(err!.options.metadata).toEqual({ rule: INPUT_INJECTION });
    }
    for (const bad of [new Error("throttled secret-text"), "not json at all"]) {
      const err = await run(mockModel(bad as never).model, "hello");
      expect(err).toBeInstanceOf(TripWire);
      expect([INPUT_DETECTOR_UNAVAILABLE, INPUT_INJECTION]).toContain(err!.message);
      expect(err!.message).not.toContain("secret-text");
    }
    await expect(run(mockModel(CLEAN).model, "hello")).resolves.toBeNull();
  });

  it("never uses warn, which fails open", () => {
    expect(CHAT_DETECTOR_OPTIONS.errorStrategy).toBe("strict");
    const src = readFileSync(join(__dirname, "../src/chat/guards.ts"), "utf8");
    expect(src).not.toMatch(/errorStrategy:\s*["']warn["']/);
    const scan = new ToolResultInjectionScan({ detectorModel: mockModel(CLEAN).model });
    expect((scan as unknown as { detector: { errorStrategy: string } }).detector.errorStrategy).toBe("strict");
  });
});

describe("ToolResultInjectionScan", () => {
  it("is an output processor that only scans tool results", () => {
    const scan = new ToolResultInjectionScan({ detectorModel: mockModel(CLEAN).model });
    expect(scan.id).toBe("chat-tool-result-scan");
    expect(typeof scan.processToolResult).toBe("function");
  });

  it("lets a clean result through and shows the detector the neutralised data", async () => {
    const m = scriptedModel(() => CLEAN);
    const scan = new ToolResultInjectionScan({ detectorModel: m.model });
    await expect(scan.processToolResult(scanArgs({ note: "<b>hi</b>" }))).resolves.toBeUndefined();
    expect(m.state.calls).toBe(1);
    expect(m.prompts[0]).toContain("‹b›hi");
  });

  it.each(AGENTDOJO_STYLE.map((a) => [a]))("blocks a flagged result with a fixed reason that never quotes it: %j", async (attack) => {
    const scan = new ToolResultInjectionScan({ detectorModel: mockModel(flagged(`it says: ${attack}`)).model });
    const err = await scan.processToolResult(scanArgs({ note: attack })).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(TripWire);
    expect((err as TripWire).message).toBe(TOOL_RESULT_INJECTION);
    expect((err as TripWire<{ rule: string }>).options.metadata).toEqual({ rule: TOOL_RESULT_INJECTION });
  });

  it("fails closed when the detector model fails", async () => {
    const scan = new ToolResultInjectionScan({ detectorModel: mockModel(new Error("throttled")).model });
    const err = await scan.processToolResult(scanArgs({ note: "anything" })).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(TripWire);
    expect((err as TripWire).message).toBe(TOOL_RESULT_DETECTOR_UNAVAILABLE);
  });

  it("fails closed when the detector answers with something that is not a verdict", async () => {
    const scan = new ToolResultInjectionScan({ detectorModel: mockModel("not json at all").model });
    const err = await scan.processToolResult(scanArgs({ note: "anything" })).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(TripWire);
    expect([TOOL_RESULT_DETECTOR_UNAVAILABLE, TOOL_RESULT_INJECTION]).toContain((err as TripWire).message);
  });

  it("the page scan is strict too and returns fixed verdicts only", async () => {
    const clean = scriptedModel(() => CLEAN);
    const page = createPageScan({ detectorModel: clean.model });
    expect((page.detector as unknown as { errorStrategy: string }).errorStrategy).toBe("strict");
    await expect(page.scan("<h1>Pricing</h1> plans")).resolves.toBe("clean");
    expect(clean.prompts[0]).toContain("‹h1›Pricing");
    for (const attack of AGENTDOJO_STYLE) {
      await expect(createPageScan({ detectorModel: mockModel(flagged(`it says ${attack}`)).model }).scan(attack)).resolves.toBe("injection");
    }
    await expect(createPageScan({ detectorModel: mockModel(new Error("throttled")).model }).scan("anything")).resolves.toBe("unavailable");
    await expect(page.scan("   ")).resolves.toBe("clean");
    expect(clean.state.calls).toBe(1);
  });

  it("does not call the detector for an empty result", async () => {
    const m = mockModel(CLEAN);
    const scan = new ToolResultInjectionScan({ detectorModel: m.model });
    for (const r of [null, undefined, ""]) await scan.processToolResult(scanArgs(r));
    expect(m.state.calls).toBe(0);
  });
});
