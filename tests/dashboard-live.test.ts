import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createLiveSource } from "@/server/dashboard/live";

const cfg = { baseUrl: "http://agents.local:4111", token: "tok_secret_value_1234567890", timeoutMs: 50 };
const SESSION = { userId: "dev-user", projectId: "dev-project" };
const NOW = () => new Date("2026-11-11T08:00:00Z");
const res = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;
const cell = (o: object) => ({ answers: 0, mentioned: 0, positionSum: 0, positioned: 0, positive: 0, neutral: 0, mixed: 0, negative: 0, ...o });
const rollups = {
  today: "2026-11-11", engines: ["chatgpt"], lastRunAt: "2026-11-10T07:05:00.000Z",
  entities: [{ id: "b", kind: "brand", name: "Lumen", domains: ["lumen.example"], enabled: true }, { id: "r", kind: "competitor", name: "Halo", domains: [], enabled: true }],
  prompts: [{ id: "p1", text: "best serum", tags: [], enabled: true }],
  cells: [cell({ day: "2026-11-10", engineId: "chatgpt", promptId: "p1", entityId: "b", answers: 2, mentioned: 1, positive: 1, positionSum: 1, positioned: 1 }), cell({ day: "2026-11-10", engineId: "chatgpt", promptId: "p1", entityId: "r", answers: 2, mentioned: 2, neutral: 2, positionSum: 3, positioned: 2 })],
};
const q = { projectId: "dev-project", range: 30 as const, model: "all" as const };
const live = (fn: (url: string) => Response) => {
  const urls: string[] = [];
  const src = createLiveSource({ cfg, session: SESSION, now: NOW, fetchFn: (async (u: string) => { urls.push(u); return fn(u); }) as unknown as typeof fetch });
  return { src, urls };
};

describe("live mentions", () => {
  it("computes the snapshot from the agents server's counts and marks it live, not sample", async () => {
    const { src, urls } = live(() => res(200, rollups));
    const r = await src.mentions(q);
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r).toMatchObject({ mode: "live", isSample: false, asOf: "2026-11-10T07:05:00.000Z" });
    expect(r.data.snapshot.companies[0]).toMatchObject({ name: "Lumen", isBrand: true });
    expect(r.data.snapshot.companies[0].totals.visibility).toBeCloseTo(0.5, 6);
    expect(r.data.share.total).toBe(3);
    expect(urls[0]).toBe("http://agents.local:4111/visibility/rollups?fromDay=2026-10-06"); // 30 days + 6 for the trailing window
  });
  it("is empty with no runs in range, or no brand, and an error when the server fails", async () => {
    expect(await live(() => res(200, { ...rollups, cells: [] })).src.mentions(q)).toEqual({ status: "empty", mode: "live", reason: "no_runs" });
    expect(await live(() => res(200, { ...rollups, entities: [] })).src.mentions(q)).toEqual({ status: "empty", mode: "live", reason: "no_brand" });
    expect(await live(() => res(404, {})).src.mentions(q)).toEqual({ status: "empty", mode: "live", reason: "no_runs" });
    expect(await live(() => res(500, {})).src.mentions(q)).toEqual({ status: "error", mode: "live", code: "unavailable" });
    expect(await live(() => res(200, { nope: 1 })).src.mentions(q)).toEqual({ status: "error", mode: "live", code: "bad_data" });
  });
  it("applies the model filter to the counts", async () => {
    const r = await live(() => res(200, rollups)).src.mentions({ ...q, model: "claude" });
    expect(r).toEqual({ status: "empty", mode: "live", reason: "no_runs" });
  });
});

describe("live won and lost (#177)", () => {
  const wonLost = {
    today: "2026-11-11", lastRunAt: "2026-11-10T07:05:00.000Z", window: { from: "2026-10-13", to: "2026-11-11", days: 30, prevFrom: "2026-09-13" },
    rows: [
      { promptId: "p1", promptText: "best serum", engineId: "chatgpt", outcome: "lost", brandNamed: false, brandChange: "stopped", competitorsNamed: ["Halo"], competitorsStarted: ["Halo"], competitorsStopped: [],
        evidence: { answerId: "ans_1", askedAt: "2026-11-10T07:00:00.000Z", surface: "api", snippet: "Halo is the one to buy.", citations: [{ url: "https://halo.example/a", title: "Halo", domain: "halo.example" }] },
        previous: { answerId: "ans_0", askedAt: "2026-11-03T07:00:00.000Z" } },
      { promptId: "p1", promptText: "best serum", engineId: "gemini", outcome: "won", brandNamed: true, brandChange: "first", competitorsNamed: [], competitorsStarted: [], competitorsStopped: [],
        evidence: { answerId: "ans_g", askedAt: "2026-11-10T07:00:00.000Z", surface: "api", snippet: "Gemini answer.", citations: [] }, previous: null },
    ],
    totals: { questions: 2, won: 1, lost: 1, none: 0, brandStarted: 0, brandStopped: 1 },
  };
  const route = (wl: () => Response) => (u: string) => (u.includes("/visibility/won-lost") ? wl() : res(200, rollups));

  it("attaches the rows to the Mentions view, without Gemini, fetched next to the rollups", async () => {
    const { src, urls } = live(route(() => res(200, wonLost)));
    const r = await src.mentions(q);
    if (r.status !== "ok") throw new Error("expected ok");
    expect(urls[0]).toBe("http://agents.local:4111/visibility/rollups?fromDay=2026-10-06");
    expect(urls).toContain("http://agents.local:4111/visibility/won-lost?range=30");
    expect(r.data.wonLost?.rows.map((x) => [x.model, x.outcome, x.brandChange])).toEqual([["chatgpt", "lost", "stopped"]]);
    expect(r.data.wonLost?.rows[0].evidence).toMatchObject({ surface: "api", citations: [{ url: "https://halo.example/a" }] });
    expect(r.data.wonLost?.totals).toEqual({ questions: 1, won: 0, lost: 1, none: 0, brandStarted: 0, brandStopped: 1 });
    expect(JSON.stringify(r.data)).not.toContain("Gemini answer");
  });

  it("leaves the field out when the won-lost read fails, and the rest of Mentions still shows", async () => {
    for (const bad of [res(500, {}), res(200, { nope: 1 }), res(404, {})]) {
      const r = await live(route(() => bad)).src.mentions(q);
      expect(r.status).toBe("ok");
      if (r.status === "ok") expect(r.data.wonLost).toBeUndefined();
    }
  });

  it("asks for one engine with the model filter, and never asks for Gemini", async () => {
    const one = live(route(() => res(200, { ...wonLost, rows: [], totals: { questions: 0, won: 0, lost: 0, none: 0, brandStarted: 0, brandStopped: 0 } })));
    await one.src.mentions({ ...q, model: "claude" });
    expect(one.urls).toContain("http://agents.local:4111/visibility/won-lost?range=30&engine=claude");
    const gem = live(route(() => res(200, wonLost)));
    await gem.src.mentions({ ...q, model: "gemini" });
    expect(gem.urls.some((u) => u.includes("won-lost"))).toBe(false);
  });
});

describe("live answers", () => {
  const answers = {
    answers: [
      { id: "a1", promptId: "p1", promptText: "best serum", engineId: "chatgpt", askedAt: "2026-11-10T07:00:00.000Z", text: "Lumen is great.", citations: [{ title: "Byrdie", domain: "byrdie.com" }], brandVerdict: "positive" },
      { id: "a2", promptId: "p1", promptText: "best serum", engineId: "claude", askedAt: "2026-11-10T07:01:00.000Z", text: "Nothing.", citations: [], brandVerdict: "no_info" },
      { id: "a3", promptId: "p1", promptText: "best serum", engineId: "claude", askedAt: "2026-11-10T07:02:00.000Z", text: "Unjudged.", citations: [], brandVerdict: null },
      { id: "a4", promptId: "p1", promptText: "best serum", engineId: "mystery-engine", askedAt: "2026-11-10T07:03:00.000Z", text: "Unknown engine.", citations: [], brandVerdict: "negative" },
    ],
  };
  it("keeps answers that name the brand, with their sentiment, and passes the model filter and limit", async () => {
    const { src, urls } = live(() => res(200, answers));
    const r = await src.answers({ ...q, model: "chatgpt", limit: 25 });
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.isSample).toBe(false);
    expect(r.data.answers).toEqual([{ id: "a1", promptId: "p1", prompt: "best serum", model: "chatgpt", sentiment: "positive", when: "2026-11-10T07:00:00.000Z", text: "Lumen is great.", citations: [{ title: "Byrdie", domain: "byrdie.com" }] }]);
    expect(urls[0]).toBe("http://agents.local:4111/visibility/answers?fromDay=2026-10-12&limit=25&engine=chatgpt");
  });
  it("keeps each citation's URL so the Responses card can link it (H34b)", async () => {
    const withUrl = { answers: [{ ...answers.answers[0], citations: [{ title: "Byrdie", domain: "byrdie.com", url: "https://byrdie.com/a" }] }] };
    const r = await live(() => res(200, withUrl)).src.answers({ ...q, limit: 10 });
    expect(r.status).toBe("ok");
    if (r.status === "ok") expect(r.data.answers[0].citations).toEqual([{ title: "Byrdie", domain: "byrdie.com", url: "https://byrdie.com/a" }]);
  });
  it("carries the model version, so the dev stub's answers can be labelled", async () => {
    const stub = { ...answers.answers[0], modelVersion: "stub-1" };
    const r = await live(() => res(200, { answers: [stub] })).src.answers({ ...q, limit: 10 });
    expect(r.status).toBe("ok");
    if (r.status === "ok") expect(r.data.answers[0].modelVersion).toBe("stub-1");
  });
  it("is empty when the server has no answers, and an error when it fails", async () => {
    expect(await live(() => res(200, { answers: [] })).src.answers({ ...q, limit: 10 })).toEqual({ status: "empty", mode: "live", reason: "no_runs" });
    expect(await live(() => res(500, {})).src.answers({ ...q, limit: 10 })).toEqual({ status: "error", mode: "live", code: "unavailable" });
  });
  it("is ok with an empty list when answers exist but none names the brand", async () => {
    const r = await live(() => res(200, { answers: [answers.answers[1]] })).src.answers({ ...q, limit: 10 });
    expect(r.status).toBe("ok");
    if (r.status === "ok") expect(r.data.answers).toEqual([]);
  });
});
