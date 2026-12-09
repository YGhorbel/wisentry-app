import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyBrief, type Brief } from "../src/brief/schema";
import { memoryLedgerStore, sha256, type LedgerStore } from "../src/ledger/store";
import { newSourceId } from "../src/ledger/schema";
import { createClaimsRoute } from "../src/visibility/claims-route";
import { memoryVisStore } from "../src/visibility/store-memory";
import type { VisStore } from "../src/visibility/store";
import { newEntityId, newPromptId, type AnswerRow } from "../src/visibility/types";

const token = "t".repeat(32);
const good = { authorization: `Bearer ${token}`, "x-wisentry-user": "dev-user", "x-wisentry-project": "dev-project" };
const other = { ...good, "x-wisentry-project": "other-project" };
type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };

let store: VisStore;
let ledger: LedgerStore;
let brief: Brief | null;
const now = () => new Date("2026-11-11T07:00:00Z");
const route = (extra: Record<string, unknown> = {}) =>
  createClaimsRoute({ store, briefs: { latest: async (p) => (p === "dev-project" ? brief : null) }, ledger, internalToken: token, now, ...extra }) as unknown as Route;
const get = async (r: Route, url = "http://agents/visibility/claims", headers: Record<string, string> = good) => {
  const h = new Headers(headers);
  const res = await r.handler({ req: { header: (n: string) => h.get(n) ?? undefined, raw: new Request(url, { headers: h }), param: () => undefined }, json: (b: unknown, status = 200) => Response.json(b, { status }) });
  return { status: res.status, body: (await res.json()) as any };
};

async function world() {
  const brand = await store.saveEntity({ id: newEntityId(), projectId: "dev-project", kind: "brand", name: "Lumen", domains: ["lumen.example"], aliases: [], entityKey: "lumen", source: "brief", enabled: true });
  const prompt = await store.savePrompt({ id: newPromptId(), projectId: "dev-project", text: "where can I buy a vitamin c serum", textHash: "h1", tags: [], systemTags: [], source: "brief", enabled: true });
  const run = (await store.claimRun({ projectId: "dev-project", runKey: "k", triggeredBy: "manual", now: new Date("2026-11-10T07:00:00Z") })) as { runId: string };
  const a: AnswerRow = {
    id: "ans_aaaaaaaaaaaaaaaaaaaa", projectId: "dev-project", runId: run.runId, promptId: prompt.id, engineId: "chatgpt", surface: "api", modelVersion: "m", jobKey: "j1",
    askedAt: new Date("2026-11-10T07:00:00Z"), day: "2026-11-10", status: "ok", text: "Lumen ships only in Germany.", textHash: "h",
    citations: [{ url: "https://byrdie.com/a", title: "Byrdie", domain: "byrdie.com", index: 0 }], sources: [], searchQueries: [], inputTokens: 1, outputTokens: 1, costUsd: 0, judgeStatus: "pending",
  };
  await store.insertAnswer(a);
  await store.writeMentions([{ projectId: "dev-project", answerId: a.id, entityId: brand.id, judgeVersion: "j1", verdict: "neutral", mentioned: true, quote: "Lumen ships only in Germany", judgeKind: "llm", judgeModel: "m" }]);
  await store.markJudged("dev-project", a.id, "judged", "j1");
  const addPage = async (url: string, text: string, quote: string) => {
    const src = await ledger.addSource({ id: newSourceId(), projectId: "dev-project", url, sourceType: "page", fetchedAt: "2026-11-01T00:00:00Z", text, textHash: sha256(text), threadKey: url });
    await ledger.addEvidence({ projectId: "dev-project", sourceId: src.id, quote, kind: "observed", confidence: 1 });
  };
  await addPage("https://lumen.example/shipping", "We ship to Germany, France and Spain.", "We ship to Germany, France and Spain.");
  await addPage("https://reddit.com/r/x", "Lumen only ships to Germany lol", "Lumen only ships to Germany lol");
  return { brand, prompt, a };
}

beforeEach(() => {
  store = memoryVisStore();
  ledger = memoryLedgerStore();
  brief = { ...emptyBrief({ projectId: "dev-project", sourceUrl: "https://lumen.example", createdBy: "site" }), countries: { status: "confirmed", value: ["Germany", "France"] } };
});

describe("GET /visibility/claims", () => {
  it("is a GET on /visibility/claims and refuses callers without the token or identity", async () => {
    const r = route();
    expect([r.method, r.path]).toEqual(["GET", "/visibility/claims"]);
    for (const h of [{}, { ...good, authorization: "Bearer nope" }, { authorization: good.authorization, "x-wisentry-user": "dev-user" }]) {
      expect((await get(r, undefined, h as Record<string, string>)).status).toBe(403);
    }
  });

  it("rejects an unknown or malformed query", async () => {
    for (const q of ["?range=12", "?engine=Bad Engine", "?project=x"]) expect((await get(route(), `http://agents/visibility/claims${q}`)).status).toBe(400);
  });

  it("checks brand claims against the Brief and brand-domain evidence only, unchecked with no judge", async () => {
    await world();
    const r = await get(route());
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ today: "2026-11-11", checked: false, window: { from: "2026-10-13", to: "2026-11-11", days: 30 }, counts: { supported: 0, contradicted: 0, unverified: 1 } });
    expect(r.body.claims).toHaveLength(1);
    expect(r.body.claims[0]).toMatchObject({ promptText: "where can I buy a vitamin c serum", engineId: "chatgpt", surface: "api", claim: "Lumen ships only in Germany", label: "unverified", cause: "not_checked" });
    expect(r.body.claims[0].facts).toEqual([
      { text: "Countries: Germany, France", origin: "founder" },
      { text: "We ship to Germany, France and Spain.", origin: "site", url: "https://lumen.example/shipping" },
    ]);
    expect(JSON.stringify(r.body)).not.toMatch(/reddit|ans_|ent_|prm_|ev_|src_/);
  });

  it("labels with an injected judge and counts the verdicts", async () => {
    await world();
    const judge = vi.fn(async (_c: { text: string }, fs: readonly { id: string }[]) => ({ verdict: "contradicted" as const, usedIds: [fs[1]!.id] }));
    const r = await get(route({ judge }));
    expect(r.body.checked).toBe(true);
    expect(r.body.counts.contradicted).toBe(1);
    expect(r.body.claims[0].facts).toEqual([{ text: "We ship to Germany, France and Spain.", origin: "site", url: "https://lumen.example/shipping" }]);
  });

  it("never shows one project's claims to another, and works with no Brief or ledger", async () => {
    await world();
    expect((await get(route(), undefined, other)).body.claims).toEqual([]);
    brief = null;
    const r = await get(createClaimsRoute({ store, briefs: { latest: async () => null }, internalToken: token, now }) as unknown as Route);
    expect(r.body.claims[0]).toMatchObject({ label: "unverified", cause: "no_facts" });
  });

  it("filters by engine and range", async () => {
    await world();
    expect((await get(route(), "http://agents/visibility/claims?engine=claude")).body.claims).toEqual([]);
    expect((await get(route(), "http://agents/visibility/claims?engine=chatgpt&range=7")).body.claims).toHaveLength(1);
  });

  it("answers 503 with no detail and logs no claim text when a store fails", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await world();
    ledger.searchEvidence = async () => { throw new Error("Lumen ships only in Germany"); };
    const r = await get(route());
    expect(r).toEqual({ status: 503, body: { error: "Unavailable" } });
    expect(JSON.stringify([...err.mock.calls, ...warn.mock.calls])).not.toMatch(/Lumen|Germany/);
    err.mockRestore(); warn.mockRestore();
  });
});
