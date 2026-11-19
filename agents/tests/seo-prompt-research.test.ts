// Prompt research v1: one ranked list of visibility prompts (suggested, brief, user, Search Console), ranked by Search Console impressions. Fakes only.
import { describe, expect, it } from "vitest";
import { memGscStore, type GscPull } from "../src/seo/gsc/store";
import { memMatchStore } from "../src/seo/match-store";
import { MATCH_METHOD, type QueryMatch } from "../src/seo/match";
import { rankPrompts } from "../src/seo/prompt-research";
import { memoryVisStore } from "../src/visibility/store-memory";
import { newPromptId, type Origin } from "../src/visibility/types";
import { promptHash } from "../src/visibility/seed";

const P = "p1";
const row = (key: string, impressions: number, clicks = 0) => ({ key, clicks, impressions, ctr: 0.1, position: 5 });
const pull = (queries: ReturnType<typeof row>[]): GscPull => ({ siteUrl: "sc-domain:acme.io", startDate: "2026-10-21", endDate: "2026-11-17", pulledAt: "2026-11-17T12:00:00.000Z", queries, pages: [], sitemaps: [], inspections: [] });
const hit = (query: string, promptId: string): QueryMatch => ({ query, promptId, score: 1, method: MATCH_METHOD, matched: true });
const un = (query: string): QueryMatch => ({ query, score: 0.1, method: MATCH_METHOD, matched: false });

async function setup(prompts: { text: string; source: Origin; enabled?: boolean }[], queries: ReturnType<typeof row>[] = [], matches: (ids: string[]) => QueryMatch[] = () => []) {
  const gsc = memGscStore(), matchStore = memMatchStore(), vis = memoryVisStore();
  const ids: string[] = [];
  for (const p of prompts) {
    const id = newPromptId();
    ids.push(id);
    await vis.savePrompt({ id, projectId: P, text: p.text, textHash: promptHash(p.text), tags: [], systemTags: [], source: p.source, enabled: p.enabled ?? true });
  }
  if (queries.length) {
    const pid = await gsc.save(P, pull(queries));
    await matchStore.replace(P, pid, MATCH_METHOD, matches(ids));
  }
  return { deps: { projectId: P, gsc, vis, matches: matchStore }, ids };
}

describe("rankPrompts", () => {
  it("merges suggested and Search Console prompts into one list, highest impressions first", async () => {
    const { deps } = await setup(
      [{ text: "best crm for founders", source: "suggested" }, { text: "crm pricing compared", source: "search_console", enabled: false }, { text: "how to pick a crm", source: "suggested" }],
      [row("best crm founders", 50, 2), row("crm pricing compared", 400, 9)],
      (i) => [hit("best crm founders", i[0]!), hit("crm pricing compared", i[1]!)],
    );
    const r = await rankPrompts(deps);
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.ranked.map((x) => x.text)).toEqual(["crm pricing compared", "best crm for founders", "how to pick a crm"]);
    expect(r.ranked.map((x) => x.rank)).toEqual([1, 2, 3]);
    expect(r.ranked[0]).toMatchObject({ source: "search_console", enabled: false, impressions: 400, clicks: 9 });
    expect(r.ranked[2]).toMatchObject({ impressions: 0, clicks: 0, signal: "none" });
  });
  it("adds up several queries matched to the same prompt", async () => {
    const { deps } = await setup([{ text: "best crm", source: "suggested" }], [row("best crm", 30, 1), row("top crm", 70, 4)], (i) => [hit("best crm", i[0]!), hit("top crm", i[0]!)]);
    const r = await rankPrompts(deps);
    expect(r.status === "ok" && r.ranked[0]).toMatchObject({ impressions: 100, clicks: 5, signal: "search_console" });
  });
  it("counts an unmatched query whose text equals a stored prompt (a candidate saved before the next match run)", async () => {
    const { deps } = await setup([{ text: "Crm   for founders", source: "search_console", enabled: false }], [row("crm for founders", 80, 3)], () => [un("crm for founders")]);
    const r = await rankPrompts(deps);
    expect(r.status === "ok" && r.ranked[0]).toMatchObject({ impressions: 80, clicks: 3 });
  });
  it("ties on impressions go to user over brief over suggested over search_console, then text", async () => {
    const { deps } = await setup([
      { text: "d prompt", source: "search_console" }, { text: "c prompt", source: "suggested" }, { text: "b prompt", source: "brief" }, { text: "a2 prompt", source: "user" }, { text: "a1 prompt", source: "user" },
    ]);
    const r = await rankPrompts(deps);
    expect(r.status === "ok" && r.ranked.map((x) => x.text)).toEqual(["a1 prompt", "a2 prompt", "b prompt", "c prompt", "d prompt"]);
  });
  it("ties on impressions go to clicks first", async () => {
    const { deps } = await setup([{ text: "few clicks", source: "user" }, { text: "many clicks", source: "suggested" }], [row("few clicks", 10, 1), row("many clicks", 10, 5)], (i) => [hit("few clicks", i[0]!), hit("many clicks", i[1]!)]);
    const r = await rankPrompts(deps);
    expect(r.status === "ok" && r.ranked.map((x) => x.text)).toEqual(["many clicks", "few clicks"]);
  });
  it("keeps disabled prompts in the list and marks them", async () => {
    const { deps } = await setup([{ text: "off prompt", source: "suggested", enabled: false }]);
    const r = await rankPrompts(deps);
    expect(r.status === "ok" && r.ranked[0]?.enabled).toBe(false);
  });
  it("with no pull, still ranks the stored prompts and says there is no search signal", async () => {
    const { deps } = await setup([{ text: "only prompt", source: "suggested" }]);
    const r = await rankPrompts(deps);
    expect(r).toMatchObject({ status: "ok", pullId: null });
    expect(r.status === "ok" && r.ranked).toHaveLength(1);
  });
  it("with no prompts returns an empty list", async () => {
    const { deps } = await setup([]);
    expect(await rankPrompts(deps)).toMatchObject({ status: "ok", ranked: [] });
  });
  it("does not read another project's prompts and rejects a bad project id", async () => {
    const { deps } = await setup([{ text: "mine", source: "suggested" }]);
    const r = await rankPrompts({ ...deps, projectId: "p2" });
    expect(r.status === "ok" && r.ranked).toEqual([]);
    await expect(rankPrompts({ ...deps, projectId: "" })).rejects.toThrow();
  });
});
