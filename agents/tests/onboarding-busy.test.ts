import { describe, expect, it } from "vitest";
import { Mastra } from "@mastra/core/mastra";
import { BUSY_PART, BUSY_REPLY } from "../src/onboarding/busy";
import { createOnboardingRoutes } from "../src/onboarding/routes";
import { runTurn } from "../src/onboarding/turn";
import { createOnboardingTurnWorkflow } from "../src/onboarding/workflow";
import { CTX, makeDeps, recordingEmit } from "./helpers/onboarding-fakes";

// 2026-11-19 founder bug: with the free chain dead, every turn showed the fixed fallback questions and the stream failed.
// A whole chain failing now says so ("the AI is busy") instead of asking a template question as if nothing happened.

const TEMPLATE = /What are you building|What do you want|Who is it for/;

/** An emit whose text and piped model parts land in one writer, like a workflow step. */
function pipedEmit() {
  const written: Array<{ type?: string; text?: string }> = [];
  const pipe = new WritableStream({ write(chunk) { written.push(chunk as { type?: string }); } });
  const parts: string[] = [];
  const emit = { text: async (d: string) => { const w = pipe.getWriter(); await w.write({ text: d }); w.releaseLock(); }, data: (t: string) => { parts.push(t); }, pipe };
  return { emit, written, parts };
}

describe("the Guide when the AI is busy", () => {
  it("understanding fails on a dead chain: says the AI is busy, asks no template question, offers no chips and skips the reply model", async () => {
    const { deps, calls } = makeDeps({ understandFails: true });
    const rec = recordingEmit();
    const r = await runTurn(deps, CTX, { message: "A sleep tracker for shift workers" }, rec.emit);
    expect(r.busy).toBe(true);
    expect(r.reply).toBe(BUSY_REPLY);
    expect(rec.text).toBe(BUSY_REPLY);
    expect(rec.text).not.toMatch(TEMPLATE);
    expect(r.chips).toEqual([]);
    expect(calls.respond).toBe(0);
    expect(rec.parts.map((p) => p.type)).toContain(BUSY_PART);
    expect(r.record.fallbacks).toBe(1);
    expect(r.record.asked).toEqual({}); // the question was never asked, so it does not count
    expect(await deps.transcript.recent(r.record.threadId, CTX.userId, 10)).toEqual([]); // the retry resends the message: nothing to repeat
  });

  it("a malformed understanding (the model answered) still asks from templates", async () => {
    const { deps } = makeDeps({ understandFails: true, understandCause: "bad_shape", respondFails: true });
    const rec = recordingEmit();
    const r = await runTurn(deps, CTX, { message: "A sleep tracker" }, rec.emit);
    expect(r.busy).toBe(false);
    expect(r.reply).toMatch(TEMPLATE);
    expect(rec.parts.map((p) => p.type)).not.toContain(BUSY_PART);
  });

  it("the reply model throws before any text: busy, not a template", async () => {
    const { deps } = makeDeps({ respondFails: true });
    const rec = recordingEmit();
    const r = await runTurn(deps, CTX, { message: "A sleep tracker" }, rec.emit);
    expect(r.busy).toBe(true);
    expect(rec.text).toBe(BUSY_REPLY);
    expect(rec.parts.map((p) => p.type)).toContain(BUSY_PART);
  });

  it("an error-only reply stream never reaches the step writer; the busy text does", async () => {
    const { deps } = makeDeps({ respondErrorChunk: true });
    const p = pipedEmit();
    const r = await runTurn(deps, CTX, { message: "A sleep tracker" }, p.emit as never);
    expect(r.busy).toBe(true);
    expect(p.written.some((w) => w.type === "error")).toBe(false);
    expect(p.written.map((w) => w.text ?? "").join("")).toBe(BUSY_REPLY);
    expect(p.parts).toEqual(expect.arrayContaining(["data-brief", "data-chips", BUSY_PART]));
  });

  it("Continue still works after a busy turn", async () => {
    const { deps } = makeDeps({ understandFails: true });
    await runTurn(deps, CTX, { message: "A sleep tracker" });
    const r = await runTurn(deps, CTX, { continue: true });
    expect(r.busy).toBe(false);
    expect(r.plan.action).toBe("askLink");
  });
});

const token = "t".repeat(32);
type Route = { path: string; handler: (c: unknown) => Promise<Response> };
const good = { authorization: `Bearer ${token}`, "x-wisentry-user": CTX.userId, "x-wisentry-project": CTX.projectId };
function ctx(body: unknown) {
  const h = new Headers(good);
  const raw = new Request("http://agents/x", { method: "POST", headers: h, body: JSON.stringify(body) });
  return { req: { header: (n: string) => h.get(n) ?? undefined, raw }, json: (b: unknown, status = 200) => Response.json(b, { status }) };
}

describe("the turn stream when the reply chain is dead", () => {
  it("finishes with the busy text and part instead of failing the workflow", async () => {
    const { deps } = makeDeps({ respondErrorChunk: true });
    const wf = createOnboardingTurnWorkflow(deps);
    new Mastra({ workflows: { onboardingTurn: wf } });
    const routes = createOnboardingRoutes(deps, token, wf) as unknown as Route[];
    const res = await routes.find((r) => r.path === "/onboarding/turn")!.handler(ctx({ message: "A sleep tracker" }));
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain(`"type":"${BUSY_PART}"`);
    expect(body).toContain("The AI is busy");
    expect(body).not.toContain("could not finish that turn");
    expect(body).not.toContain("No endpoints found");
    expect(body).not.toContain(`"type":"error"`);
  });
});
