import { describe, expect, it, vi } from "vitest";
import { withSpace } from "../src/ledger/embed";
import type { ExampleIndex } from "../src/ask-router/examples";
import type { Choose } from "../src/ask-router/choose";
import { ROUTER_MISS, route, type RouterDeps } from "../src/ask-router/router";

const SPACE = { model: "test/axes", version: "1", dims: 768 as const };
const v = (...xs: number[]) => [...xs, ...new Array(768 - xs.length).fill(0)];
const INDEX: ExampleIndex = { space: SPACE, items: [
  { widgetId: "share", vector: v(1, 0, 0) },
  { widgetId: "sentiment", vector: v(0, 1, 0) },
  { widgetId: "none", vector: v(0, 0, 1) },
] };
const OPTS = { minSim: 0.6, margin: 0.05 };

/** An embedder that maps the ask to a fixed vector and counts its calls. */
function fakeEmbed(vec: number[]) {
  const calls: string[][] = [];
  const embed = withSpace(async (texts: string[]) => { calls.push(texts); return texts.map(() => vec); }, SPACE);
  return { embed, calls };
}

function deps(over: Partial<RouterDeps> = {}) {
  const misses: string[] = [];
  const lines: string[] = [];
  const choose = vi.fn<Choose>(async () => ({ widgetId: "visibility" }));
  const d: RouterDeps = {
    index: async () => INDEX, choose, nearest: OPTS,
    recordMiss: async (p) => { misses.push(p); },
    log: (l) => { lines.push(JSON.stringify(l)); },
    ...over,
  };
  return { d, misses, lines, choose };
}

const P = "11111111-1111-4111-8111-111111111111";

describe("ask router: three stages, first decision wins", () => {
  it("a keyword hit makes no embed and no model call", async () => {
    const e = fakeEmbed(v(1, 0, 0));
    const { d, choose } = deps({ embed: e.embed });
    expect(await route(P, "what is my share of voice", d)).toEqual({ widgetId: "share", stage: 1, outcome: "hit" });
    expect(e.calls).toEqual([]);
    expect(choose).not.toHaveBeenCalled();
  });
  it("stage 2 decides when the nearest label is clear, and embeds the ask as a query once", async () => {
    const e = fakeEmbed(v(0.1, 0.95, 0));
    const { d, choose } = deps({ embed: e.embed });
    expect(await route(P, "how do bots feel about us", d)).toEqual({ widgetId: "sentiment", stage: 2, outcome: "hit" });
    expect(e.calls).toEqual([["how do bots feel about us"]]);
    expect(choose).not.toHaveBeenCalled();
  });
  it("stage 3 runs when stage 2 cannot call it", async () => {
    const e = fakeEmbed(v(0.7, 0.7, 0));
    const { d, choose } = deps({ embed: e.embed });
    expect(await route(P, "something vague", d)).toEqual({ widgetId: "visibility", stage: 3, outcome: "hit" });
    expect(choose).toHaveBeenCalledTimes(1);
  });
  it("stage 3 runs when there is no embedder, or the index or embedder fails", async () => {
    expect((await route(P, "x", deps().d)).stage).toBe(3);
    expect((await route(P, "x", deps({ embed: fakeEmbed(v(1)).embed, index: async () => { throw new Error("db down"); } }).d)).stage).toBe(3);
    const broken = withSpace(async () => { throw new Error("embed down"); }, SPACE);
    expect((await route(P, "x", deps({ embed: broken }).d)).stage).toBe(3);
    expect((await route(P, "x", deps({ embed: fakeEmbed(v(1)).embed, index: async () => null }).d)).stage).toBe(3);
  });
  it("none from stage 2 or stage 3 records exactly one router_none miss", async () => {
    const a = deps({ embed: fakeEmbed(v(0, 0, 1)).embed });
    expect(await route(P, "tell me a joke", a.d)).toEqual({ widgetId: "none", stage: 2, outcome: "none" });
    expect(a.misses).toEqual([P]);
    const b = deps({ choose: async () => ({ widgetId: "none" }) });
    expect(await route(P, "tell me a joke", b.d)).toEqual({ widgetId: "none", stage: 3, outcome: "none" });
    expect(b.misses).toEqual([P]);
    expect(ROUTER_MISS).toEqual({ widgetGroup: "none", closestWidgetId: "none", reason: "router_none" });
  });
  it("a fallback or an error answers none and records no miss", async () => {
    const f = deps({ choose: async () => ({ error: "fallback" }) });
    expect(await route(P, "x", f.d)).toEqual({ widgetId: "none", stage: 3, outcome: "fallback" });
    for (const error of ["budget", "tripwire", "threw"] as const) {
      const e = deps({ choose: async () => ({ error }) });
      expect(await route(P, "x", e.d)).toEqual({ widgetId: "none", stage: 3, outcome: "error" });
      expect(e.misses).toEqual([]);
    }
    expect(f.misses).toEqual([]);
  });
  it("with no stage able to decide, the ask is unrouted and no miss is recorded", async () => {
    const u = deps({ choose: undefined });
    expect(await route(P, "x", u.d)).toEqual({ widgetId: "none", stage: 2, outcome: "unrouted" });
    expect(u.misses).toEqual([]);
  });
  it("a failing miss store never fails the route", async () => {
    const d = deps({ choose: async () => ({ widgetId: "none" }), recordMiss: async () => { throw new Error("store down"); } }).d;
    expect(await route(P, "x", d)).toEqual({ widgetId: "none", stage: 3, outcome: "none" });
  });
  it("logs one line of ids and enums only, never the ask", async () => {
    const ask = "founder@example.com secret launch plan for my startup";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { d, lines } = deps({ embed: withSpace(async () => { throw new Error(`failed on ${ask}`); }, SPACE) });
    await route(P, ask, d);
    expect(lines).toEqual([JSON.stringify({ msg: "route", stage: 3, outcome: "hit", widgetId: "visibility" })]);
    const all = [...lines, ...warn.mock.calls.flat().map(String)].join("\n");
    expect(all).not.toContain("founder@example.com");
    expect(all).not.toContain("launch plan");
    warn.mockRestore();
  });
  it("passes the abort signal to stage 3", async () => {
    const { d, choose } = deps();
    const ac = new AbortController();
    await route(P, "x", d, ac.signal);
    expect(choose).toHaveBeenCalledWith("x", ac.signal);
  });
});
