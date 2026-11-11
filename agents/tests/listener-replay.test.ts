import { mkdtempSync, readdirSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SourceError } from "../src/listener/sources/types";
import { g1RunsDir, replayAdapter } from "../src/listener/sources/replay";

const DIR = new URL("../fixtures/listener/", import.meta.url).pathname;
const q = (text: string, community?: string) => ({ text, community, intent: "pain" as const, hash: text });

describe("replay adapter on synthetic fixtures", () => {
  const a = replayAdapter({ dir: DIR, fetchedAt: "2026-11-04T00:00:00Z" });
  it("is a free adapter with page size 10", () => { expect(a.paid).toBe(false); expect(a.pageSize).toBe(10); expect(a.id).toBe("replay"); });
  it("search matches all query words, sorted by url", async () => {
    const r = await a.search(q("budget app"), 0, {});
    expect(r.hits.length).toBeGreaterThan(3);
    expect(r.hits.map((h) => h.url)).toEqual([...r.hits.map((h) => h.url)].sort());
    expect((await a.search(q("budget app zzzz"), 0, {})).hits).toHaveLength(0);
  });
  it("search filters by community", async () => {
    const r = await a.search(q("app", "r/petcare"), 0, {});
    expect(r.hits.length).toBeGreaterThan(0);
    expect(r.hits.every((h) => h.community === "r/petcare")).toBe(true);
  });
  it("pages by 10", async () => {
    const dir = mkdtempSync(join(tmpdir(), "replay-"));
    mkdirSync(join(dir, "search"));
    const results = Array.from({ length: 25 }, (_, i) => ({ name: `thing ${i}`, url: `https://www.reddit.com/r/x/comments/1xaa${String(i).padStart(3, "0")}/t/`, content: "alpha", type: "page" }));
    writeFileSync(join(dir, "search", "s.json"), JSON.stringify({ q: "alpha", data: { results } }));
    const p = replayAdapter({ dir });
    const [p0, p1, p2] = [await p.search(q("alpha"), 0, {}), await p.search(q("alpha"), 1, {}), await p.search(q("alpha"), 2, {})];
    expect([p0.hits.length, p1.hits.length, p2.hits.length]).toEqual([10, 10, 5]);
    expect([p0.hasMore, p1.hasMore, p2.hasMore]).toEqual([true, true, false]);
  });
  it("fetch returns the stored page by reddit id, with engagement and fetchedAt", async () => {
    const page = await a.fetch("https://old.reddit.com/r/budgetfan/comments/1xmm001/whatever/", {});
    expect(page.title).toMatch(/budget/i);
    expect(page.text).toMatch(/3 days ago/);
    expect(page.engagement?.comments).toBe(12);
    expect(page.fetchedAt).toBe("2026-11-04T00:00:00.000Z");
  });
  it("fetch of an unknown url is not_found", async () => {
    await expect(a.fetch("https://www.reddit.com/r/x/comments/zzzzzz/t/", {})).rejects.toMatchObject({ kind: "not_found" });
  });
  it("injected faults surface as typed SourceErrors", async () => {
    const f = replayAdapter({ dir: DIR, faults: { "https://www.reddit.com/r/petcare/comments/1xmm008/blocked_page": new SourceError("blocked", 403) } });
    await expect(f.fetch("https://www.reddit.com/r/petcare/comments/1xmm008/blocked_page/", {})).rejects.toMatchObject({ kind: "blocked", status: 403 });
    const g = replayAdapter({ dir: DIR, faults: { "search:budget": new SourceError("auth", 401) } });
    await expect(g.search(q("budget"), 0, {})).rejects.toBeInstanceOf(SourceError);
  });
  it("never writes into its directory", async () => {
    const snap = () => readdirSync(DIR, { recursive: true }).map((f) => `${f}:${statSync(join(DIR, String(f))).mtimeMs}`).sort().join("|");
    const before = snap();
    const p = replayAdapter({ dir: DIR });
    await p.search(q("budget app"), 0, {});
    await p.fetch("https://www.reddit.com/r/budgetfan/comments/1xmm001/x/", {});
    expect(snap()).toBe(before);
  });
});

const g1 = g1RunsDir(process.env);
describe.skipIf(!g1)("replay adapter on research/g1-runs (skipped: research/g1-runs not found; set LISTENER_REPLAY_DIR)", () => {
  it("loads search results and pages (counts only)", async () => {
    const a = replayAdapter({ dir: g1! });
    const r = await a.search(q("app"), 0, {});
    expect(r.hits.length).toBeGreaterThan(0);
  }, 30_000);
});

describe("replay adapter survives a hostile folder", () => {
  it("skips symlinks (and loops), oversized files and malformed urls, and still loads the rest", async () => {
    const { symlinkSync } = await import("node:fs");
    const dir = mkdtempSync(join(tmpdir(), "replay-bad-"));
    mkdirSync(join(dir, "search"));
    symlinkSync(dir, join(dir, "loop")); // a loop back to the folder
    symlinkSync("/etc/hostname", join(dir, "search", "outside.json"));
    writeFileSync(join(dir, "search", "huge.json"), "x".repeat(5_000_001));
    writeFileSync(join(dir, "search", "ok.json"), JSON.stringify({ q: "alpha", data: { results: [
      { name: "alpha one", url: "https://www.reddit.com/r/x/comments/1xaa001/t/", content: "alpha", type: "page" },
      { name: "alpha bad", url: "not a url /comments/zzz", content: "alpha", type: "page" },
    ] } }));
    const hits = (await replayAdapter({ dir }).search(q("alpha"), 0, {})).hits;
    expect(hits).toHaveLength(1);
  });
});
