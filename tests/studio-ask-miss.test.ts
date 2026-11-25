// Founder chat step 3: an ask the chat cannot answer is counted on the agents server as three ids and enums, fire-and-forget.
// Fakes only: the sample source, a recordMiss spy and a fake fetch. No model, no network.
import { readUIMessageStream, parseJsonEventStream, uiMessageChunkSchema } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { sampleSource } from "@/lib/dashboard/source/sample";
import { WIDGET_REGISTRY } from "@/lib/dashboard/widget-registry";
import { VisualisePartSchema } from "@/lib/studio/types";
import { missFor, recordCapabilityMiss } from "@/server/agents/capability-miss";
import { handleAsk } from "@/server/studio/ask";

const dev = { DEPLOY_ENV: "development" };
const noLimit = { hit: () => true };
const ASK = "zebra quokka marmalade";
const post = (body: unknown) => new Request("http://localhost/api/studio/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const deps = (recordMiss?: (s: unknown, m: unknown) => Promise<void>) => ({ env: dev, limiter: noLimit, sourceFor: () => sampleSource, ...(recordMiss ? { recordMiss } : {}) });

async function partOf(res: Response) {
  const chunks = parseJsonEventStream({ stream: res.body!, schema: uiMessageChunkSchema }).pipeThrough(
    new TransformStream({ transform(r, c) { if (!r.success) throw r.error; c.enqueue(r.value); } }),
  );
  let last;
  for await (const m of readUIMessageStream({ stream: chunks as never })) last = m;
  return VisualisePartSchema.parse(last!.parts[0]);
}

afterEach(() => vi.restoreAllMocks());

describe("missFor", () => {
  it("is none for no text or text close to nothing", () => {
    expect(missFor(null, "unknown_widget")).toEqual({ widgetGroup: "none", closestWidgetId: "none", reason: "no_match" });
    expect(missFor(ASK, "unknown_widget")).toEqual({ widgetGroup: "none", closestWidgetId: "none", reason: "no_match" });
  });

  it("names the closest widget and its group for text that shares words", () => {
    const m = missFor("which backlinks point at me", "unknown_widget");
    expect(m).toEqual({ widgetGroup: WIDGET_REGISTRY.backlinks.group, closestWidgetId: "backlinks", reason: "no_match" });
  });

  it("uses the matched widget for a widget the chat cannot show", () => {
    expect(missFor("anything", "unsupported_widget", "citations")).toEqual({ widgetGroup: "cited", closestWidgetId: "citations", reason: "not_showable" });
  });
});

describe("handleAsk records capability misses", () => {
  it("records an unknown ask once, as three keys holding none of the ask's words", async () => {
    const recordMiss = vi.fn(async () => {});
    const res = await handleAsk(post({ text: ASK }), deps(recordMiss));
    expect(res.status).toBe(200);
    expect((await partOf(res)).output).toEqual({ status: "error", code: "unknown_widget" });
    expect(recordMiss).toHaveBeenCalledTimes(1);
    const [session, miss] = recordMiss.mock.calls[0] as unknown as [unknown, Record<string, string>];
    expect(session).toEqual({ userId: expect.any(String), projectId: expect.any(String) });
    expect(Object.keys(miss).sort()).toEqual(["closestWidgetId", "reason", "widgetGroup"]);
    const sent = JSON.stringify(miss);
    for (const w of ASK.split(" ")) expect(sent).not.toContain(w);
  });

  it("records a matched but unshowable widget as not_showable", async () => {
    const recordMiss = vi.fn(async () => {});
    const res = await handleAsk(post({ text: "Which sites cite me" }), deps(recordMiss));
    const out = (await partOf(res)).output;
    expect(out).toEqual({ status: "error", code: "unsupported_widget" });
    expect(recordMiss).toHaveBeenCalledTimes(1);
    expect((recordMiss.mock.calls[0] as unknown as [unknown, { reason: string }])[1].reason).toBe("not_showable");
  });

  it("gives the same 200 stream when recordMiss rejects or throws", async () => {
    const ok = await partOf(await handleAsk(post({ text: ASK }), deps(async () => {})));
    const rejecting = await handleAsk(post({ text: ASK }), deps(async () => { throw new Error("down"); }));
    expect(rejecting.status).toBe(200);
    expect((await partOf(rejecting)).output).toEqual(ok.output);
    const throwing = await handleAsk(post({ text: ASK }), deps((() => { throw new Error("sync"); }) as never));
    expect(throwing.status).toBe(200);
  });

  it("records nothing for an ok answer", async () => {
    const recordMiss = vi.fn(async () => {});
    const res = await handleAsk(post({ text: "Chart my share of voice" }), deps(recordMiss));
    expect((await partOf(res)).output.status).toBe("ok");
    expect(recordMiss).not.toHaveBeenCalled();
  });
});

describe("recordCapabilityMiss", () => {
  const cfg = { baseUrl: "http://agents.test", token: "tok", timeoutMs: 60_000 };
  const session = { userId: "u1", projectId: "p1" };

  it("posts only the three keys with the identity headers and a short timeout", async () => {
    const fetchFn = vi.fn(async () => new Response(null, { status: 204 }));
    await recordCapabilityMiss(cfg, session, { widgetGroup: "cited", closestWidgetId: "citations", reason: "not_showable", text: ASK } as never, fetchFn as never);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://agents.test/studio/capability-misses");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ widgetGroup: "cited", closestWidgetId: "citations", reason: "not_showable" });
    expect(init.headers).toEqual({ authorization: "Bearer tok", "x-wisentry-user": "u1", "x-wisentry-project": "p1", "content-type": "application/json" });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("never throws, and is a no-op without agents config", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchFn = vi.fn(async () => { throw new Error(`refused ${ASK}`); });
    await expect(recordCapabilityMiss(cfg, session, missFor(null, "unknown_widget"), fetchFn as never)).resolves.toBeUndefined();
    await expect(recordCapabilityMiss(cfg, session, missFor(null, "unknown_widget"), (async () => new Response(null, { status: 503 })) as never)).resolves.toBeUndefined();
    expect(warn.mock.calls.flat().join(" ")).not.toContain("zebra");
    const unused = vi.fn();
    await recordCapabilityMiss(null, session, missFor(null, "unknown_widget"), unused as never);
    expect(unused).not.toHaveBeenCalled();
  });
});
