import { describe, expect, it, vi } from "vitest";
import { createLinkupClient, type Transport } from "../src/linkup/client";
import { createBudget, DEFAULT_BUDGET } from "../src/listener/budget";
import { runListener } from "../src/listener/run";
import { parseDomains } from "../src/listener/sources/domains";
import { linkupAdapter } from "../src/listener/sources/linkup";
import { SourceError } from "../src/listener/sources/types";
import { NOW, budgetBrief, makeDeps, rid } from "./helpers/listener-fakes";

const domains = parseDomains([
  { domain: "oldforum.org", type: "forum", terms: "internal_test_only" },
  { domain: "reviews.io", type: "review", terms: "internal_test_only" },
]);
const pid = () => `test-linkup-${rid()}`;
const body = (n: number) => `Thread number ${n}: I keep losing track of shared expenses with my partner and I am looking for a budget app. ` + "More words about the problem. ".repeat(30);
const brief = (kw: string[]) => budgetBrief("x", { keywords: { status: "observed", value: kw, quote: "q" }, targetCommunities: { status: "missing" } });

type Rig = { calls: { path: string; body: Record<string, unknown> }[]; deps: ReturnType<typeof makeDeps> };
function rig(o: { results?: (type: string) => { type: string; name: string; url: string; content: string }[]; page?: (url: string) => string | number; budget?: Partial<typeof DEFAULT_BUDGET>; kw?: string[]; types?: ("forum" | "review")[] }): Rig {
  const calls: Rig["calls"] = [];
  const searched: Record<string, number> = {}; // results come back for the first search of each type only: one Brief gives several queries
  const transport: Transport = async (url, init) => {
    const b = JSON.parse(init.body) as Record<string, unknown>;
    calls.push({ path: new URL(url).pathname, body: b });
    if (new URL(url).pathname === "/v1/search") {
      const type = (b.includeDomains as string[])[0] === "oldforum.org" ? "forum" : "review";
      const first = (searched[type] = (searched[type] ?? 0) + 1) === 1;
      return { status: 200, json: async () => ({ results: first ? (o.results ?? (() => []))(type) : [] }) };
    }
    const r = (o.page ?? (() => body(1)))(b.url as string);
    return typeof r === "number" ? { status: r, json: async () => ({}) } : { status: 200, json: async () => ({ markdown: r }) };
  };
  let t = 0;
  const client = createLinkupClient({ key: "k_secret", transport, now: () => t, sleep: async (ms) => { t += ms; } });
  const adapters = (o.types ?? ["forum", "review"]).map((type) => linkupAdapter({ client, domains, type, clock: () => NOW }));
  const d = makeDeps({ brief: brief(o.kw ?? ["budget app"]), budget: { ...DEFAULT_BUDGET, ...o.budget } });
  d.deps.adapters = adapters;
  return { calls, deps: d };
}
const run = async (r: Rig, p = pid()) => {
  const out = await runListener(r.deps.deps, p);
  if (out.kind !== "finished") throw new Error("expected finished");
  return out.run;
};
const hit = (host: string, n: number, content = "c") => ({ type: "text", name: `Title ${n}`, url: `https://${host}/t/${n}`, content });

describe("listener run with Linkup adapters", () => {
  it("a non-Reddit thread with no date anywhere is kept and counted age_unknown", async () => {
    const r = rig({ results: (type) => (type === "forum" ? [hit("oldforum.org", 1)] : []), types: ["forum"] });
    const run1 = await run(r);
    expect(run1.counts).toMatchObject({ newPosts: 1, ageUnknown: 1 });
    expect(run1.counts["ageUnknown@linkup:forum"]).toBe(1);
  });

  it("a snippet date older than the window drops the hit before any fetch; per-type dated counters are kept", async () => {
    const r = rig({ results: () => [hit("oldforum.org", 1, "posted 2026-09-01 by someone"), hit("oldforum.org", 2, "posted 2026-11-05 by someone")], types: ["forum"] });
    const out = await run(r);
    expect(out.counts).toMatchObject({ staleBeforeFetch: 1, hitDated: 2, newPosts: 1, uniqueHits: 2 });
    expect(out.counts["hitDated@linkup:forum"]).toBe(2);
    expect(r.calls.filter((c) => c.path === "/v1/fetch")).toHaveLength(1);
  });

  it("page text overrides a snippet date after fetch", async () => {
    const r = rig({ results: () => [hit("oldforum.org", 1, "posted 2026-11-05 by someone")], page: () => "Posted 40 days ago by someone. " + body(1), types: ["forum"] });
    const out = await run(r);
    expect(out.counts).toMatchObject({ staleAfterFetch: 1 });
    expect(out.counts.newPosts ?? 0).toBe(0);
  });

  it("skips by negative keyword are counted per source too", async () => {
    const r = rig({ results: () => [{ type: "text", name: "Great deal", url: "https://oldforum.org/t/9", content: "check out my new thing" }], types: ["forum"] });
    const out = await run(r);
    expect(out.counts.selfPromotion).toBe(1);
    expect(out.counts["selfPromotion@linkup:forum"]).toBe(1);
  });

  it("counters are split per source type", async () => {
    const r = rig({ results: (type) => [hit(type === "forum" ? "oldforum.org" : "reviews.io", type === "forum" ? 1 : 2)] });
    const out = await run(r);
    expect(out.counts["hits@linkup:forum"]).toBe(1);
    expect(out.counts["hits@linkup:review"]).toBe(1);
    expect(out.counts.hits).toBe(2);
  });

  it("a review-site page is stored as a review source and a forum thread stays a post", async () => {
    const r = rig({ results: (type) => [hit(type === "forum" ? "oldforum.org" : "reviews.io", type === "forum" ? 1 : 2)], page: (u) => (u.includes("reviews.io") ? "Their support team never answered my emails about a refund and the delivery arrived late twice. " + "Shipping was slow and packaging was damaged. ".repeat(30) : body(1)) });
    const added: { url: string; sourceType: string }[] = [];
    const ledger = r.deps.ledger;
    const addSource = ledger.addSource.bind(ledger);
    ledger.addSource = async (src) => { added.push({ url: src.url, sourceType: src.sourceType }); return addSource(src); };
    await run(r);
    const byHost = Object.fromEntries(added.map((x) => [new URL(x.url).host, x.sourceType]));
    expect(byHost).toEqual({ "oldforum.org": "post", "reviews.io": "review" });
  });

  it("cost_usd is filled from the published prices", async () => {
    const r = rig({ results: () => [hit("oldforum.org", 1)], types: ["forum"] });
    const out = await run(r);
    const searches = r.calls.filter((c) => c.path === "/v1/search").length;
    expect(searches).toBeGreaterThan(1);
    expect(out.costUsd).toBeCloseTo(searches * 0.005 + 0.001, 9); // forum searches + one standard fetch
    expect(out.calls).toBe(searches + 1 + 1); // paid calls plus the one classifier call
  });

  it("the dollar ceiling stops the run mid-way with stop_reason budget and no further HTTP call", async () => {
    const r = rig({ results: () => [1, 2, 3, 4, 5].map((n) => hit("oldforum.org", n)), budget: { maxUsd: 0.008 }, types: ["forum"] });
    const out = await run(r);
    expect(out).toMatchObject({ status: "cancelled", stopReason: "budget" });
    const spent = r.calls.reduce((s, c) => s + (c.path === "/v1/search" ? 0.005 : 0.001), 0);
    expect(spent).toBeLessThanOrEqual(0.008 + 1e-9);
    expect(r.calls.length).toBeLessThan(6);
    expect(out.counts.queryFailed ?? 0).toBe(0);
    expect(out.counts.fetchFailed ?? 0).toBe(0);
  });

  it("a ceiling too small for even one search sends nothing", async () => {
    const r = rig({ budget: { maxUsd: 0.001 }, types: ["forum"] });
    const out = await run(r);
    expect(r.calls).toHaveLength(0);
    expect(out).toMatchObject({ status: "cancelled", stopReason: "budget" });
  });

  it("an outer ceiling stops a run that still has room of its own", async () => {
    const r = rig({ results: () => [hit("oldforum.org", 1)], types: ["forum"] });
    r.deps.deps.parentBudget = createBudget({ ...DEFAULT_BUDGET, maxPaidCalls: 100, maxUsd: 0.006 });
    const out = await run(r);
    expect(out).toMatchObject({ status: "cancelled", stopReason: "budget" });
    expect(r.deps.deps.parentBudget.spent().paidUsd).toBeLessThanOrEqual(0.006 + 1e-9);
  });

  it("a 402 cancels the remaining jobs", async () => {
    const r = rig({ results: () => [hit("oldforum.org", 1)], page: () => 402, kw: ["budget app", "app best"] });
    const out = await run(r);
    expect(out).toMatchObject({ status: "cancelled", stopReason: "source_payment" });
    expect(r.calls.filter((c) => c.path === "/v1/search").length).toBeLessThanOrEqual(2);
  });

  it("a 401 cancels the remaining jobs", async () => {
    const r = rig({ results: () => [hit("oldforum.org", 1)], page: () => 401 });
    expect(await run(r)).toMatchObject({ status: "cancelled", stopReason: "source_auth" });
  });

  it("results off the allow-list are counted and never fetched", async () => {
    const r = rig({ results: () => [hit("oldforum.org.evil.io", 1), hit("evil.io", 2), hit("oldforum.org", 3)], types: ["forum"] });
    const out = await run(r);
    expect(out.counts.offAllowlist).toBe(2);
    expect(r.calls.filter((c) => c.path === "/v1/fetch").map((c) => c.body.url)).toEqual(["https://oldforum.org/t/3"]);
  });

  it("a community-scoped query is only searched by community sources", async () => {
    const withCommunity = budgetBrief("x", { keywords: { status: "observed", value: ["budget app"], quote: "q" }, targetCommunities: { status: "observed", value: ["r/budgetfan"], quote: "q" } });
    const r = rig({ types: ["forum"] });
    r.deps.deps.briefs = { latest: async () => withCommunity };
    await run(r);
    expect(r.calls.every((c) => !String(c.body.q).includes("r/budgetfan"))).toBe(true);
  });

  it("failed fetches are also counted by error kind, never by url", async () => {
    const r = rig({ results: () => [hit("oldforum.org", 1)], page: () => 504, types: ["forum"] });
    const out = await run(r);
    expect(out.counts.fetchFailed).toBe(1);
    expect(out.counts["fetchFailed:transient"]).toBe(1);
    expect(out.counts["fetchFailed:transient@linkup:forum"]).toBe(1);
    expect(out.counts["fetchFailed:transient:504@linkup:forum"]).toBe(1);
  });

  it("a paid fetch failing with a bad request is a failed fetch, not a stop", async () => {
    const r = rig({ results: () => [hit("oldforum.org", 1)], page: () => 409, types: ["forum"] });
    const out = await run(r);
    expect(out.counts.fetchFailed).toBe(1);
    expect(out.stopReason).not.toBe("budget");
  });

  it("log entries and counts hold rule names and numbers only", async () => {
    const secret = "SECRETTITLE";
    const r = rig({ results: () => [{ type: "text", name: secret, url: "https://oldforum.org/t/secret-path", content: "secret snippet" }], page: () => "Secret page text. " + body(1), types: ["forum"] });
    const spies = (["log", "info", "warn", "error"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const out = await run(r);
    const all = JSON.stringify([out.log, out.counts, out.quote, spies.map((s) => s.mock.calls)]);
    for (const bad of [secret, "secret-path", "oldforum.org", "Secret page", "secret snippet", "budget app", "k_secret"]) expect(all).not.toContain(bad);
    spies.forEach((s) => s.mockRestore());
  });

  it("SourceError kinds surface as before (replay unaffected)", () => {
    expect(new SourceError("bad_request", 400).kind).toBe("bad_request");
    expect(createBudget(DEFAULT_BUDGET).quote("paid", { usd: 0.001 })).toBe(true);
  });
});
