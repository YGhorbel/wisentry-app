import { readUIMessageStream, parseJsonEventStream, uiMessageChunkSchema } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { sampleSource } from "@/lib/dashboard/source/sample";
import type { DashboardSource } from "@/lib/dashboard/source/types";
import { VisualisePartSchema } from "@/lib/studio/types";
import { handleAsk } from "@/server/studio/ask";

const dev = { DEPLOY_ENV: "development" };
const noLimit = { hit: () => true };
const src = (s: DashboardSource = sampleSource) => () => s;
const post = (body: unknown, raw?: string) =>
  new Request("http://localhost/api/studio/ask", {
    method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.9", origin: "http://localhost" }, body: raw ?? JSON.stringify(body),
  });

async function partOf(res: Response) {
  const chunks = parseJsonEventStream({ stream: res.body!, schema: uiMessageChunkSchema }).pipeThrough(
    new TransformStream({ transform(r, c) { if (!r.success) throw r.error; c.enqueue(r.value); } }),
  );
  let last;
  for await (const m of readUIMessageStream({ stream: chunks as never })) last = m;
  expect(last?.parts).toHaveLength(1);
  return VisualisePartSchema.parse(last!.parts[0]);
}

afterEach(() => vi.restoreAllMocks());

describe("POST /api/studio/ask (H28)", () => {
  it("answers 404 outside the dev session", async () => {
    const res = await handleAsk(post({ text: "Chart my share of voice" }), { env: {}, limiter: noLimit, sourceFor: src() });
    expect(res.status).toBe(404);
    const prod = await handleAsk(post({ text: "x" }), { env: { DEPLOY_ENV: "production" }, limiter: noLimit, sourceFor: src() });
    expect(prod.status).toBe(404);
  });

  it("answers 400 on a bad body, an empty question or one over 500 characters", async () => {
    for (const req of [post(null, "{not json"), post({}), post({ text: "" }), post({ text: "a".repeat(501) }), post({ text: "hi", projectId: "p" }), post({ intentId: "share", range: 14 })]) {
      const res = await handleAsk(req, { env: dev, limiter: noLimit, sourceFor: src() });
      expect(res.status).toBe(400);
    }
  });

  it("answers 429 at the limit, keyed on the user and a hashed IP", async () => {
    const keys: string[] = [];
    const limiter = { hit: (k: string) => { keys.push(k); return false; } };
    const res = await handleAsk(post({ text: "Chart my share of voice" }), { env: dev, limiter, sourceFor: src() });
    expect(res.status).toBe(429);
    expect(keys[0]).toMatch(/^dev-user:[0-9a-f]+$/);
    expect(keys[0]).not.toContain("203.0.113.9");
  });

  it("streams one ok tool-visualise part for a showable question, with the session's project", async () => {
    const seen: string[] = [];
    const s: DashboardSource = { ...sampleSource, mentions: async (q) => { seen.push(q.projectId); return sampleSource.mentions(q); } };
    const res = await handleAsk(post({ text: "Chart my share of voice", range: 7 }), { env: dev, limiter: noLimit, sourceFor: src(s) });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const part = await partOf(res);
    expect(part.input).toEqual({ widgetId: "share", range: 7 });
    expect(part.output.status).toBe("ok");
    if (part.output.status === "ok") expect(part.output.item.title).toBe("[SAMPLE] Share of voice, 7 days");
    expect(seen).toEqual(["dev-project"]);
  });

  it("takes a known intent id", async () => {
    const res = await handleAsk(post({ intentId: "sentiment" }), { env: dev, limiter: noLimit, sourceFor: src() });
    const part = await partOf(res);
    expect(part.input).toEqual({ widgetId: "sentiment" });
    expect(part.output.status).toBe("ok");
  });

  it("gives unknown_widget with an empty input when nothing matches, or the intent id is unknown", async () => {
    for (const body of [{ text: "zzqx" }, { intentId: "nope" }]) {
      const part = await partOf(await handleAsk(post(body), { env: dev, limiter: noLimit, sourceFor: src() }));
      expect(part.input).toEqual({});
      expect(part.output).toEqual({ status: "error", code: "unknown_widget" });
    }
  });

  it("gives unsupported_widget for a widget the Studio cannot show yet", async () => {
    const part = await partOf(await handleAsk(post({ text: "What changed this week" }), { env: dev, limiter: noLimit, sourceFor: src() }));
    expect(part.input).toEqual({});
    expect(part.output).toEqual({ status: "error", code: "unsupported_widget" });
  });

  it("passes empty states through and maps a throwing source to unavailable", async () => {
    const empty: DashboardSource = { ...sampleSource, mentions: async () => ({ status: "empty", mode: "live", reason: "no_runs" }) };
    const p1 = await partOf(await handleAsk(post({ text: "Chart my share of voice" }), { env: dev, limiter: noLimit, sourceFor: src(empty) }));
    expect(p1.output).toEqual({ status: "empty", reason: "no_runs" });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const p2 = await partOf(await handleAsk(post({ text: "Chart my share of voice" }), {
      env: dev, limiter: noLimit, sourceFor: () => { throw new Error("boom"); },
    }));
    expect(p2.output).toEqual({ status: "error", code: "unavailable" });
  });

  it("never logs the question text or the IP (canary)", async () => {
    const canary = "share of voice canary-7f3a9 for founder@example.com";
    const lines: string[] = [];
    for (const m of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { lines.push(a.map(String).join(" ")); });
    }
    const res = await handleAsk(post({ text: canary }), { env: dev, limiter: noLimit, sourceFor: src() });
    const body = await res.text();
    await handleAsk(post({ text: `zz ${canary}` }), { env: dev, limiter: noLimit, sourceFor: () => { throw new Error(canary); } });
    const all = lines.join("\n");
    expect(all).not.toContain("canary-7f3a9");
    expect(all).not.toContain("founder@example.com");
    expect(all).not.toContain("203.0.113.9");
    expect(body).not.toContain("canary-7f3a9");
  });
});
