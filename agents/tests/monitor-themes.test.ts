import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { newThemeId } from "../src/insights/schema";
import { memoryInsightStore } from "../src/insights/store";
import { newSourceId } from "../src/ledger/schema";
import { memoryLedgerStore, pgLedgerStore, type LedgerStore } from "../src/ledger/store";
import { EMBED_DIM } from "../src/models";
import { FAKE_SPACE } from "../src/ledger/embed";
import { assignToThemes, cosine, describeItems, meanVector, seedFromInsights, sourceKeyOf, matchSimFromEnv } from "../src/monitor/themes";
import { memoryThemeStore, type ThemeStore } from "../src/monitor/store";
import { pgThemeStore } from "../src/monitor/store-pg";

const rid = () => Math.random().toString(36).slice(2, 10);
/** Topic k is one direction; each item adds a small private noise, so items of one topic sit near 0.92 and topics sit at 0. */
const vec = (topic: number, n: number): number[] => {
  const v = new Array<number>(EMBED_DIM).fill(0);
  v[topic] = 1;
  v[200 + (n % 700)] = 0.3;
  return v;
};
type Seed = { topic: number; n: number; day: string; host?: string; embed?: boolean };

async function seed(ledger: LedgerStore, projectId: string, items: Seed[]): Promise<string[]> {
  const ids: string[] = [];
  for (const [i, it] of items.entries()) {
    const text = `post ${projectId} ${it.topic}-${it.n}-${i}`;
    const s = await ledger.addSource({
      id: newSourceId(), projectId, url: `https://${it.host ?? "forum.example"}/t/${rid()}${i}`, sourceType: "fixture", fetchedAt: "2026-11-30T00:00:00Z",
      publishedAt: `${it.day}T10:00:00Z`, language: "en", text, textHash: `h-${projectId}-${i}-${rid()}`, threadKey: `${projectId}-t${i}-${rid()}`,
    });
    const e = await ledger.addEvidence({ projectId, sourceId: s.id, quote: text, kind: "observed", confidence: 0.8, language: "en", publishedAt: `${it.day}T10:00:00Z` });
    if (it.embed !== false) await ledger.setEmbedding(projectId, e.id, vec(it.topic, it.n), FAKE_SPACE);
    ids.push(e.id);
  }
  return ids;
}
const partition = async (themes: ThemeStore, p: string) => {
  const out: string[] = [];
  for (const t of await themes.listActive(p)) out.push((await themes.getMembers(p, t.id)).map((m) => m.evidenceId).sort().join(","));
  return out.sort();
};

type World = { ledger: LedgerStore; themes: ThemeStore; project: () => string };
function suite(name: string, make: () => World) {
  describe(name, () => {
    const mk = (): { ledger: LedgerStore; themes: ThemeStore; project: string } => { const w = make(); return { ledger: w.ledger, themes: w.themes, project: w.project() }; };

    it("three close items make one theme, two stray ones make none", async () => {
      const { ledger, themes, project: p } = mk();
      const ids = await seed(ledger, p, [{ topic: 1, n: 1, day: "2026-11-01" }, { topic: 1, n: 2, day: "2026-11-02" }, { topic: 1, n: 3, day: "2026-11-03" }, { topic: 5, n: 1, day: "2026-11-01" }, { topic: 9, n: 1, day: "2026-11-01" }]);
      const r = await assignToThemes({ ledger, themes, space: FAKE_SPACE }, p, ids);
      expect(r).toMatchObject({ created: 1, extended: 0, assigned: 3, unmatched: 2 });
      const [t] = await themes.listActive(p);
      expect(t).toMatchObject({ size: 3, firstDay: "2026-11-01", lastDay: "2026-11-03", status: "active" });
      expect(r.touched).toEqual([t!.id]);
    });

    it("the same topic seen on later days joins the same theme: the id stays, the size and last day grow", async () => {
      const { ledger, themes, project: p } = mk();
      const first = await seed(ledger, p, [1, 2, 3].map((n) => ({ topic: 1, n, day: `2026-11-0${n}` })));
      await assignToThemes({ ledger, themes, space: FAKE_SPACE }, p, first);
      const [before] = await themes.listActive(p);
      const later = await seed(ledger, p, [4, 5].map((n) => ({ topic: 1, n, day: `2026-11-1${n}` })));
      const r = await assignToThemes({ ledger, themes, space: FAKE_SPACE }, p, later);
      expect(r).toMatchObject({ created: 0, extended: 1, assigned: 2 });
      const after = await themes.listActive(p);
      expect(after.map((t) => t.id)).toEqual([before!.id]);
      expect(after[0]).toMatchObject({ size: 5, firstDay: "2026-11-01", lastDay: "2026-11-15" });
      expect(after[0]!.centroid).not.toEqual(before!.centroid);
    });

    it("a different topic becomes a second theme and leaves the first alone", async () => {
      const { ledger, themes, project: p } = mk();
      await assignToThemes({ ledger, themes, space: FAKE_SPACE }, p, await seed(ledger, p, [1, 2, 3].map((n) => ({ topic: 1, n, day: "2026-11-01" }))));
      const [a] = await themes.listActive(p);
      const r = await assignToThemes({ ledger, themes, space: FAKE_SPACE }, p, await seed(ledger, p, [1, 2, 3].map((n) => ({ topic: 7, n, day: "2026-11-02" }))));
      expect(r.created).toBe(1);
      const all = await themes.listActive(p);
      expect(all).toHaveLength(2);
      expect(all.find((t) => t.id === a!.id)!.size).toBe(3);
    });

    it("running it twice on the same ids changes nothing", async () => {
      const { ledger, themes, project: p } = mk();
      const ids = await seed(ledger, p, [1, 2, 3].map((n) => ({ topic: 2, n, day: "2026-11-01" })));
      await assignToThemes({ ledger, themes, space: FAKE_SPACE }, p, ids);
      const snap = await partition(themes, p);
      const r = await assignToThemes({ ledger, themes, space: FAKE_SPACE }, p, ids);
      expect(r).toMatchObject({ assigned: 0, created: 0, extended: 0, alreadyAssigned: 3 });
      expect(await partition(themes, p)).toEqual(snap);
    });

    it("the grouping does not depend on the order of the ids", async () => {
      const a = mk(), b = mk();
      const spec: Seed[] = [1, 2, 3, 4].map((n) => ({ topic: 3, n, day: "2026-11-01" })).concat([1, 2, 3].map((n) => ({ topic: 4, n, day: "2026-11-02" })));
      const idsA = await seed(a.ledger, a.project, spec);
      const idsB = await seed(b.ledger, b.project, spec);
      await assignToThemes({ ledger: a.ledger, themes: a.themes, space: FAKE_SPACE }, a.project, idsA);
      await assignToThemes({ ledger: b.ledger, themes: b.themes, space: FAKE_SPACE }, b.project, [...idsB].reverse());
      const sizes = async (w: typeof a) => (await w.themes.listActive(w.project)).map((t) => t.size).sort();
      expect(await sizes(a)).toEqual([3, 4]);
      expect(await sizes(b)).toEqual([3, 4]);
    });

    it("items without a stored vector are counted, not guessed", async () => {
      const { ledger, themes, project: p } = mk();
      const ids = await seed(ledger, p, [{ topic: 1, n: 1, day: "2026-11-01" }, { topic: 1, n: 2, day: "2026-11-01" }, { topic: 1, n: 3, day: "2026-11-01", embed: false }]);
      const r = await assignToThemes({ ledger, themes, space: FAKE_SPACE }, p, ids);
      expect(r).toMatchObject({ noVector: 1, created: 0, unmatched: 2 });
      expect(await themes.listActive(p)).toHaveLength(0);
    });

    it("another project's themes are never matched and its items never join", async () => {
      const w = make();
      const a = w.project(), b = w.project();
      await assignToThemes({ ledger: w.ledger, themes: w.themes, space: FAKE_SPACE }, a, await seed(w.ledger, a, [1, 2, 3].map((n) => ({ topic: 1, n, day: "2026-11-01" }))));
      const idsB = await seed(w.ledger, b, [4, 5].map((n) => ({ topic: 1, n, day: "2026-11-02" })));
      const r = await assignToThemes({ ledger: w.ledger, themes: w.themes, space: FAKE_SPACE }, b, idsB);
      expect(r).toMatchObject({ assigned: 0, unmatched: 2 });
      expect(await w.themes.listActive(b)).toHaveLength(0);
      const [ta] = await w.themes.listActive(a);
      expect(await w.themes.getTheme(b, ta!.id)).toBeUndefined();
      expect([...(await w.themes.assignedIds(b, idsB))]).toEqual([]);
    });

    it("an id from another project is ignored", async () => {
      const w = make();
      const a = w.project(), b = w.project();
      const idsA = await seed(w.ledger, a, [1, 2, 3].map((n) => ({ topic: 1, n, day: "2026-11-01" })));
      const r = await assignToThemes({ ledger: w.ledger, themes: w.themes, space: FAKE_SPACE }, b, idsA);
      expect(r).toMatchObject({ assigned: 0, created: 0, noVector: 3 });
    });

    it("at most maxPerRun items are taken, the rest are deferred and picked up next time", async () => {
      const { ledger, themes, project: p } = mk();
      const ids = await seed(ledger, p, [1, 2, 3, 4, 5, 6].map((n) => ({ topic: 6, n, day: "2026-11-01" })));
      const r1 = await assignToThemes({ ledger, themes, space: FAKE_SPACE }, p, ids, { maxPerRun: 3 });
      expect(r1).toMatchObject({ assigned: 3, deferred: 3 });
      const r2 = await assignToThemes({ ledger, themes, space: FAKE_SPACE }, p, ids, { maxPerRun: 3 });
      expect(r2).toMatchObject({ assigned: 3, extended: 1, deferred: 0, alreadyAssigned: 3 });
      expect((await themes.listActive(p))[0]!.size).toBe(6);
    });

    it("a new theme is named by the injected labeller; a failing labeller leaves it unnamed", async () => {
      const { ledger, themes, project: p } = mk();
      const ids = await seed(ledger, p, [1, 2, 3].map((n) => ({ topic: 8, n, day: "2026-11-01" })));
      const seen: string[][] = [];
      await assignToThemes({ ledger, themes, space: FAKE_SPACE, label: async (_p, e) => { seen.push(e); return "Late deliveries"; } }, p, ids);
      expect((await themes.listActive(p))[0]!.label).toBe("Late deliveries");
      expect(seen[0]!.sort()).toEqual([...ids].sort());
      const w2 = mk();
      const ids2 = await seed(w2.ledger, w2.project, [1, 2, 3].map((n) => ({ topic: 8, n, day: "2026-11-01" })));
      await assignToThemes({ ledger: w2.ledger, themes: w2.themes, space: FAKE_SPACE, label: async () => { throw new Error("model down"); } }, w2.project, ids2);
      expect((await w2.themes.listActive(w2.project))[0]!.label).toBeUndefined();
    });

    it("counts each item's day and independent source from its source page", async () => {
      const { ledger, themes, project: p } = mk();
      const ids = await seed(ledger, p, [{ topic: 1, n: 1, day: "2026-11-01", host: "www.forum.example/r/Cats" }, { topic: 1, n: 2, day: "2026-11-02", host: "news.example" }, { topic: 1, n: 3, day: "2026-11-02", host: "news.example" }]);
      await assignToThemes({ ledger, themes, space: FAKE_SPACE }, p, ids);
      const [t] = await themes.listActive(p);
      const m = await themes.getMembers(p, t!.id);
      expect(m.map((x) => [x.day, x.sourceKey])).toEqual([["2026-11-01", "forum.example/r/cats"], ["2026-11-02", "news.example"], ["2026-11-02", "news.example"]]);
    });

    it("a finished insight run seeds themes with their names, once", async () => {
      const { ledger, themes, project: p } = mk();
      const ids = await seed(ledger, p, [1, 2, 3, 4].map((n) => ({ topic: 2, n, day: "2026-11-01" })));
      const insights = memoryInsightStore();
      const runId = await insights.startRun({ projectId: p, mode: "segments", quote: null, now: new Date("2026-11-02T00:00:00Z") });
      await insights.saveThemes(p, runId, [{ id: newThemeId(), projectId: p, runId, label: "Price worries", evidenceIds: ids, size: ids.length }]);
      expect(await seedFromInsights({ ledger, themes, space: FAKE_SPACE, insights }, p, runId)).toEqual({ created: 1, skipped: 0 });
      expect(await seedFromInsights({ ledger, themes, space: FAKE_SPACE, insights }, p, runId)).toEqual({ created: 0, skipped: 1 });
      const [t] = await themes.listActive(p);
      expect(t).toMatchObject({ label: "Price worries", size: 4 });
      expect(t!.seededFrom).toMatch(/^thm_/);
      // Later items of that topic join the seeded theme.
      const more = await seed(ledger, p, [{ topic: 2, n: 9, day: "2026-11-05" }]);
      expect(await assignToThemes({ ledger, themes, space: FAKE_SPACE }, p, more)).toMatchObject({ extended: 1, created: 0 });
    });
  });
}

function storeContract(name: string, make: () => { themes: ThemeStore; ledger: LedgerStore; project: () => string }) {
  describe(`${name} theme store`, () => {
    it("rejects bad input and unknown themes", async () => {
      const { themes, ledger, project } = make();
      const p = project();
      const [id] = await seed(ledger, p, [{ topic: 1, n: 1, day: "2026-11-01" }]);
      const row = { evidenceId: id!, day: "2026-11-01", sourceKey: "a.example", sim: 0.9 };
      await expect(themes.createTheme({ projectId: p, space: FAKE_SPACE, centroid: [1, 2] }, [row])).rejects.toThrow(/dimension/);
      await expect(themes.createTheme({ projectId: p, space: FAKE_SPACE, centroid: vec(1, 1) }, [])).rejects.toThrow(/at least one member/);
      await expect(themes.createTheme({ projectId: p, space: FAKE_SPACE, centroid: vec(1, 1) }, [{ ...row, day: "yesterday" }])).rejects.toThrow(/YYYY-MM-DD/);
      await expect(themes.extendTheme(p, "mth_aaaaaaaaaaaaaaaaaaaa", [row], vec(1, 1))).rejects.toThrow(/not found/);
      expect(await themes.getTheme(p, "not-an-id")).toBeUndefined();
    });
    it("an evidence id belongs to one theme only, and size follows the member rows", async () => {
      const { themes, ledger, project } = make();
      const p = project();
      const ids = await seed(ledger, p, [1, 2, 3].map((n) => ({ topic: 1, n, day: `2026-11-0${n}` })));
      const rows = ids.map((evidenceId, i) => ({ evidenceId, day: `2026-11-0${i + 1}`, sourceKey: "a.example", sim: 0.9 }));
      const a = await themes.createTheme({ projectId: p, space: FAKE_SPACE, centroid: vec(1, 1), label: "A" }, rows.slice(0, 2));
      await expect(themes.createTheme({ projectId: p, space: FAKE_SPACE, centroid: vec(1, 1) }, rows.slice(0, 2))).rejects.toThrow();
      await themes.extendTheme(p, a, rows, vec(1, 2)); // the first two are ignored, the third is new
      expect(await themes.getTheme(p, a)).toMatchObject({ size: 3, firstDay: "2026-11-01", lastDay: "2026-11-03", label: "A" });
      expect((await themes.getMembers(p, a)).map((m) => m.evidenceId).sort()).toEqual([...ids].sort());
      await themes.setLabel(p, a, "B");
      expect((await themes.getTheme(p, a))!.label).toBe("B");
    });

    it("a theme keeps its space; another embedder's items never join it, and a 768 centre round-trips", async () => {
      const { themes, ledger, project } = make();
      const p = project();
      const old = await assignToThemes({ ledger, themes, space: FAKE_SPACE }, p, await seed(ledger, p, [1, 2, 3].map((n) => ({ topic: 1, n, day: "2026-11-01" }))));
      expect(old.created).toBe(1);
      // The same topic, stored by another embedder of the same size: a new theme in that space, the old one untouched.
      const ids = await seed(ledger, p, [4, 5, 6].map((n) => ({ topic: 1, n, day: "2026-11-02", embed: false })));
      for (const [i, id] of ids.entries()) await ledger.setEmbedding(p, id, vec(1, 4 + i), OTHER_1024);
      const r = await assignToThemes({ ledger, themes, space: OTHER_1024 }, p, ids);
      expect(r).toMatchObject({ created: 1, extended: 0 });
      const all = await themes.listActive(p);
      expect(all.map((t) => t.space).sort((a, b) => a.model.localeCompare(b.model))).toEqual([OTHER_1024, FAKE_SPACE].sort((a, b) => a.model.localeCompare(b.model)));
      expect(all.find((t) => t.id === old.touched[0])!.size).toBe(3);
      // A theme refuses a centre of another size; a 768 theme stores and returns its centre.
      const [m] = await seed(ledger, p, [{ topic: 9, n: 1, day: "2026-11-03", embed: false }]);
      const member = { evidenceId: m!, day: "2026-11-03", sourceKey: "a.example", sim: 0.9 };
      await expect(themes.extendTheme(p, old.touched[0]!, [member], vec768(1))).rejects.toThrow(/centroid dimension 768 does not match 1024/);
      const id768 = await themes.createTheme({ projectId: p, space: SPACE_768, centroid: vec768(2) }, [member]);
      expect(await themes.getTheme(p, id768)).toMatchObject({ space: SPACE_768, centroid: vec768(2) });
    });
  });
}
const OTHER_1024 = { model: "test/other-embed", version: "1", dims: EMBED_DIM } as const;
const SPACE_768 = { model: "test/local-embed", version: "1", dims: 768 } as const;
const vec768 = (k: number): number[] => Array.from({ length: 768 }, (_, i) => (i === k ? 1 : 0));

describe("pure helpers", () => {
  it("sourceKeyOf keeps the host, and the community for r/ addresses", () => {
    expect(sourceKeyOf("https://www.Forum.example/r/Cats/comments/x")).toBe("forum.example/r/cats");
    expect(sourceKeyOf("https://news.example/a/b?x=1")).toBe("news.example");
    expect(sourceKeyOf("not a url")).toBe("unknown");
  });
  it("cosine and meanVector", () => {
    expect(cosine([1, 0], [1, 0])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBe(0);
    expect(cosine([0, 0], [1, 1])).toBe(0);
    expect(meanVector([[1, 3], [3, 5]])).toEqual([2, 4]);
  });
  it("matchSimFromEnv reads a number between 0 and 1 and falls back otherwise", () => {
    expect(matchSimFromEnv({})).toBe(0.75);
    expect(matchSimFromEnv({ MONITOR_THEME_MATCH_SIM: "0.8" })).toBe(0.8);
    expect(matchSimFromEnv({ MONITOR_THEME_MATCH_SIM: "7" })).toBe(0.75);
    expect(matchSimFromEnv({ MONITOR_THEME_MATCH_SIM: "abc" })).toBe(0.75);
  });
  it("describeItems falls back to the fetch day and skips unknown ids", async () => {
    const ledger = memoryLedgerStore();
    const p = `test-mon-${rid()}`;
    const s = await ledger.addSource({ id: newSourceId(), projectId: p, url: "https://x.example/a", sourceType: "fixture", fetchedAt: "2026-10-05T08:00:00Z", language: "en", text: "hello there", textHash: "h1", threadKey: "t1" });
    const e = await ledger.addEvidence({ projectId: p, sourceId: s.id, quote: "hello there", kind: "observed", confidence: 0.8, language: "en" });
    expect(await describeItems(ledger, p, [e.id, "ev_" + "a".repeat(20)])).toEqual([{ id: e.id, day: "2026-10-05", sourceKey: "x.example" }]);
  });
});

const memWorld = (): World => { const ledger = memoryLedgerStore(); const themes = memoryThemeStore(); return { ledger, themes, project: () => `test-mon-${rid()}` }; };
suite("monitor themes (memory)", memWorld);
storeContract("memory", memWorld);

const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 3 }) : null;
const created: string[] = [];
describe.skipIf(!pool)("monitor themes (postgres; needs DATABASE_URL and the migrated schema)", () => {
  const pgWorld = (): World => ({ ledger: pgLedgerStore(pool!), themes: pgThemeStore(pool!), project: () => { const p = `test-mon-${rid()}`; created.push(p); return p; } });
  suite("pg", pgWorld);
  storeContract("pg", pgWorld);
  afterAll(async () => {
    // Only the throwaway ids this file created; children first.
    for (const t of ["monitor_theme_members", "monitor_themes"]) await pool!.query(`DELETE FROM app.${t} WHERE project_id = ANY($1)`, [created]);
    await pool!.query("DELETE FROM app.evidence WHERE project_id = ANY($1)", [created]);
    await pool!.query("DELETE FROM app.ledger_sources WHERE project_id = ANY($1)", [created]);
    await pool!.end();
  });
});
