// A13: prompt candidates from unmatched Search Console queries. Fixture rows, fakes only.
import { describe, expect, it } from "vitest";
import { memGscStore, type GscPull } from "../src/seo/gsc/store";
import { memMatchStore } from "../src/seo/match-store";
import { MATCH_METHOD, type QueryMatch } from "../src/seo/match";
import { MAX_CANDIDATES_PER_PULL, MIN_CANDIDATE_IMPRESSIONS, runPromptCandidates } from "../src/seo/prompt-candidates";
import { memoryVisStore } from "../src/visibility/store-memory";
import { newEntityId, newPromptId } from "../src/visibility/types";
import { promptHash } from "../src/visibility/seed";

const P = "p1";
const row = (key: string, impressions: number, clicks = 0) => ({ key, clicks, impressions, ctr: 0.1, position: 5 });
const un = (query: string): QueryMatch => ({ query, score: 0.1, method: MATCH_METHOD, matched: false });
const hit = (query: string): QueryMatch => ({ query, promptId: "prm_x", score: 1, method: MATCH_METHOD, matched: true });
const pull = (queries: ReturnType<typeof row>[]): GscPull => ({ siteUrl: "sc-domain:acme.io", startDate: "2026-10-21", endDate: "2026-11-17", pulledAt: "2026-11-17T12:00:00.000Z", queries, pages: [], sitemaps: [], inspections: [] });

async function setup(queries: ReturnType<typeof row>[], matches: QueryMatch[], opts: { skipPull?: boolean; skipMatches?: boolean } = {}) {
  const gsc = memGscStore(), matchStore = memMatchStore(), vis = memoryVisStore();
  await vis.saveEntity({ id: newEntityId(), projectId: P, kind: "brand", name: "Acme", domains: ["acme.io"], aliases: [], entityKey: "acme.io", source: "user", enabled: true });
  if (!opts.skipPull) {
    const id = await gsc.save(P, pull(queries));
    if (!opts.skipMatches) await matchStore.replace(P, id, MATCH_METHOD, matches);
  }
  return { deps: { projectId: P, gsc, vis, matches: matchStore }, vis };
}
const big = MIN_CANDIDATE_IMPRESSIONS + 100;

describe("runPromptCandidates", () => {
  it("skips a matched query", async () => {
    const { deps } = await setup([row("best crm tools", big), row("crm for founders", big)], [hit("best crm tools"), un("crm for founders")]);
    const r = await runPromptCandidates(deps);
    expect(r.status === "ok" && r.created.map((c) => c.text)).toEqual(["crm for founders"]);
  });
  it("skips a branded query", async () => {
    const { deps } = await setup([row("acme pricing", big), row("acme.io review", big), row("crm for founders", big)], [un("acme pricing"), un("acme.io review"), un("crm for founders")]);
    const r = await runPromptCandidates(deps);
    expect(r.status === "ok" && r.created.map((c) => c.text)).toEqual(["crm for founders"]);
    expect(r.status === "ok" && r.skipped.branded).toBe(2);
  });
  it("skips a query below the impressions floor, keeps one at the floor", async () => {
    const { deps } = await setup([row("low volume query", MIN_CANDIDATE_IMPRESSIONS - 1), row("floor volume query", MIN_CANDIDATE_IMPRESSIONS)], [un("low volume query"), un("floor volume query")]);
    const r = await runPromptCandidates(deps);
    expect(r.status === "ok" && r.created.map((c) => c.text)).toEqual(["floor volume query"]);
    expect(r.status === "ok" && r.skipped.below_floor).toBe(1);
  });
  it("caps at the limit, highest impressions first, ties by clicks then query", async () => {
    const qs = Array.from({ length: MAX_CANDIDATES_PER_PULL + 3 }, (_, i) => row(`query number ${String(i).padStart(2, "0")}`, big + i));
    const tied = [row("tie b query", 5000, 1), row("tie a query", 5000, 1), row("tie c query", 5000, 9)];
    const { deps, vis } = await setup([...qs, ...tied], [...qs, ...tied].map((q) => un(q.key)));
    const r = await runPromptCandidates(deps);
    if (r.status !== "ok") throw new Error("expected ok");
    expect(r.created).toHaveLength(MAX_CANDIDATES_PER_PULL);
    expect(r.created.slice(0, 3).map((c) => c.text)).toEqual(["tie c query", "tie a query", "tie b query"]);
    const rest = r.created.map((c) => c.impressions).slice(3);
    expect(rest).toEqual([...rest].sort((a, b) => b - a));
    expect(r.skipped.over_cap).toBe(qs.length + tied.length - MAX_CANDIDATES_PER_PULL);
    expect(await vis.listPrompts(P)).toHaveLength(MAX_CANDIDATES_PER_PULL);
  });
  it("stores candidates disabled, source search_console, non_branded", async () => {
    const { deps, vis } = await setup([row("crm for founders", big)], [un("crm for founders")]);
    await runPromptCandidates(deps);
    const [p] = await vis.listPrompts(P);
    expect(p).toMatchObject({ text: "crm for founders", source: "search_console", enabled: false, systemTags: ["non_branded"], textHash: promptHash("crm for founders") });
  });
  it("gives no_pull without a pull", async () => {
    const { deps, vis } = await setup([], [], { skipPull: true });
    expect(await runPromptCandidates(deps)).toEqual({ status: "no_pull" });
    expect(await vis.listPrompts(P)).toEqual([]);
  });
  it("gives no_matches when the pull has no stored match rows", async () => {
    const { deps, vis } = await setup([row("crm for founders", big)], [], { skipMatches: true });
    expect(await runPromptCandidates(deps)).toEqual({ status: "no_matches", pullId: expect.any(String) });
    expect(await vis.listPrompts(P)).toEqual([]);
  });
  it("a re-run creates no duplicates and keeps an approved candidate enabled", async () => {
    const { deps, vis } = await setup([row("crm for founders", big), row("crm for startups", big - 1)], [un("crm for founders"), un("crm for startups")]);
    const first = await runPromptCandidates(deps);
    expect(first.status === "ok" && first.created).toHaveLength(2);
    const approved = (await vis.listPrompts(P)).find((p) => p.text === "crm for founders")!;
    await vis.savePrompt({ ...approved, enabled: true }); // the founder approves one
    const r = await runPromptCandidates(deps);
    expect(r.status === "ok" && r.created).toEqual([]);
    expect(r.status === "ok" && r.skipped.already_present).toBe(2);
    const all = await vis.listPrompts(P);
    expect(all).toHaveLength(2);
    expect(all.find((p) => p.text === "crm for founders")?.enabled).toBe(true);
  });
  it("skips a query that equals an existing prompt in another case or spacing", async () => {
    const { deps, vis } = await setup([row("CRM  for founders", big)], [un("CRM  for founders")]);
    await vis.savePrompt({ id: newPromptId(), projectId: P, text: "crm for founders", textHash: promptHash("crm for founders"), tags: [], systemTags: ["non_branded"], source: "brief", enabled: true });
    const r = await runPromptCandidates(deps);
    expect(r.status === "ok" && r.created).toEqual([]);
    expect(await vis.listPrompts(P)).toHaveLength(1);
  });
  it("skips queries too short or too long to be a prompt", async () => {
    const long = "word ".repeat(30).trim();
    const { deps } = await setup([row("crm", big), row(long, big)], [un("crm"), un(long)]);
    const r = await runPromptCandidates(deps);
    expect(r.status === "ok" && r.created).toEqual([]);
    expect(r.status === "ok" && r.skipped.bad_length).toBe(2);
  });
});
