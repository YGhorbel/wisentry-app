import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { newSourceId } from "../src/ledger/schema";
import { memoryLedgerStore, pgLedgerStore } from "../src/ledger/store";
import { computeObservations, memoryObservationStore, pgObservationStore, rebuildObservations, type ObservationStore } from "../src/monitor/observations";
import { daysBetween, evaluateTheme, type Observation } from "../src/monitor/rules";
import { memoryThemeStore, type ThemeStore } from "../src/monitor/store";
import { pgThemeStore } from "../src/monitor/store-pg";
import { THRESHOLDS, thresholdsFromEnv } from "../src/monitor/thresholds";
import { EMBED_DIM } from "../src/models";
import { FAKE_SPACE } from "../src/ledger/embed";

const T = { ...THRESHOLDS };
const TODAY = "2026-11-20";
const day = (back: number) => new Date(Date.parse(`${TODAY}T00:00:00Z`) - back * 86_400_000).toISOString().slice(0, 10);
const o = (back: number, counts: Record<string, number>): Observation => ({ day: day(back), items: Object.values(counts).reduce((a, b) => a + b, 0), sources: Object.keys(counts).length, sourceCounts: counts });

describe("trend rules (provisional bars, set before any run)", () => {
  it("the bars are the founder's balanced set", () => {
    expect(T).toMatchObject({ recurringDays: 3, recurringSources: 3, recurringWindowDays: 14, growthFactor: 2, growthMinDelta: 5, growthMinItems: 8, concentratedShare: 0.5, visibilityDropPoints: 10, visibilityMinAnswers: 20, cooldownDays: 14, maxInboxPerRun: 3 });
  });
  it("recurring needs 3 distinct days and 3 independent sources inside 14 days", () => {
    const v = evaluateTheme([o(0, { a: 1 }), o(2, { b: 1 }), o(5, { c: 1 })], TODAY, T);
    expect(v.recurring).toBe(true);
    expect(v.numbers).toMatchObject({ days: 3, sources: 3, items14: 3 });
  });
  it("one thread over many days is not recurring", () => {
    const v = evaluateTheme([0, 1, 2, 3, 4].map((b) => o(b, { a: 2 })), TODAY, T);
    expect(v.recurring).toBe(false);
    expect(v.flags).toContain("concentrated");
  });
  it("three days with only two sources is not recurring", () => {
    expect(evaluateTheme([o(0, { a: 1 }), o(1, { b: 1 }), o(2, { a: 1 })], TODAY, T).recurring).toBe(false);
  });
  it("three sources on one day is not recurring (one day)", () => {
    expect(evaluateTheme([o(0, { a: 1, b: 1, c: 1 })], TODAY, T).recurring).toBe(false);
  });
  it("days outside the 14-day window do not count", () => {
    expect(evaluateTheme([o(0, { a: 1 }), o(1, { b: 1 }), o(14, { c: 1 })], TODAY, T).recurring).toBe(false);
    expect(evaluateTheme([o(0, { a: 1 }), o(1, { b: 1 }), o(13, { c: 1 })], TODAY, T).recurring).toBe(true);
  });
  it("growth: at least double the previous 7 days, +5 items, and 8 items in all", () => {
    const grow = evaluateTheme([o(10, { a: 1, b: 1 }), o(2, { a: 2, b: 2, c: 2 }), o(1, { a: 1, b: 2 })], TODAY, T);
    expect(grow.numbers).toMatchObject({ items7: 9, prev7: 2, items14: 11 });
    expect(grow.growing).toBe(true);
  });
  it("going from 1 to 2 items is not growth, and a small sample never alerts", () => {
    const v = evaluateTheme([o(9, { a: 1 }), o(1, { a: 1, b: 1 })], TODAY, T);
    expect(v.growing).toBe(false);
    expect(v.flags).toContain("small_sample");
  });
  it("double but only +4 is not growth", () => {
    const v = evaluateTheme([o(10, { a: 2, b: 2 }), o(2, { a: 3, b: 3, c: 2 })], TODAY, T);
    expect(v.numbers).toMatchObject({ items7: 8, prev7: 4 });
    expect(v.growing).toBe(false);
  });
  it("a theme dominated by one source never alerts, whatever else is true", () => {
    const v = evaluateTheme([o(0, { a: 8, b: 1 }), o(1, { c: 1 }), o(2, { b: 1 })], TODAY, T);
    expect(v.flags).toContain("concentrated");
    expect(v.recurring).toBe(false);
    expect(v.growing).toBe(false);
  });
  it("exactly half from one source is not concentrated (the bar is more than half)", () => {
    expect(evaluateTheme([o(0, { a: 2, b: 1, c: 1 })], TODAY, T).flags).not.toContain("concentrated");
  });
  it("no observations gives a quiet verdict", () => {
    expect(evaluateTheme([], TODAY, T)).toMatchObject({ recurring: false, growing: false, flags: ["small_sample"] });
  });
  it("daysBetween counts whole UTC days", () => { expect(daysBetween("2026-11-01", "2026-11-04")).toBe(3); expect(daysBetween("2026-11-04", "2026-11-01")).toBe(-3); });
  it("environment can override a bar with a positive number, and nothing else", () => {
    expect(thresholdsFromEnv({ MONITOR_RECURRING_DAYS: "4", MONITOR_COOLDOWN_DAYS: "0", MONITOR_GROWTH_FACTOR: "x" }).recurringDays).toBe(4);
    expect(thresholdsFromEnv({ MONITOR_COOLDOWN_DAYS: "0" }).cooldownDays).toBe(14);
    expect(thresholdsFromEnv({ MONITOR_GROWTH_FACTOR: "x" }).growthFactor).toBe(2);
  });
});

describe("observations", () => {
  it("counts items, distinct sources and items per source for each day", () => {
    const r = computeObservations([{ day: "2026-11-02", sourceKey: "b" }, { day: "2026-11-01", sourceKey: "a" }, { day: "2026-11-01", sourceKey: "a" }, { day: "2026-11-01", sourceKey: "c" }]);
    expect(r).toEqual([
      { day: "2026-11-01", items: 3, sources: 2, sourceCounts: { a: 2, c: 1 } },
      { day: "2026-11-02", items: 1, sources: 1, sourceCounts: { b: 1 } },
    ]);
  });
});

const rid = () => Math.random().toString(36).slice(2, 10);
function obsContract(name: string, make: () => Promise<{ themes: ThemeStore; obs: ObservationStore; project: string; evidenceIds: string[] }>) {
  describe(`${name} observation store`, () => {
    it("a rebuild replaces a theme's rows, is safe to run twice, and keeps projects apart", async () => {
      const { themes, obs, project, evidenceIds } = await make();
      const v = new Array<number>(EMBED_DIM).fill(0); v[1] = 1;
      const id = await themes.createTheme({ projectId: project, centroid: v, space: FAKE_SPACE }, evidenceIds.map((e, i) => ({ evidenceId: e, day: `2026-11-0${1 + (i % 2)}`, sourceKey: i % 2 ? "b.example" : "a.example", sim: 0.9 })));
      const first = await rebuildObservations({ themes, obs }, project, id);
      const second = await rebuildObservations({ themes, obs }, project, id);
      expect(second).toEqual(first);
      expect(await obs.list(project, id)).toEqual(first);
      expect((await obs.list(project, id, "2026-11-02")).map((x) => x.day)).toEqual(["2026-11-02"]);
      expect([...(await obs.listAll(project)).keys()]).toEqual([id]);
      expect((await obs.listAll(`other-${rid()}`)).size).toBe(0);
      expect(first.reduce((n, x) => n + x.items, 0)).toBe(evidenceIds.length);
    });
    it("a rebuild under another project's id finds no members and writes nothing for the real theme", async () => {
      const { themes, obs, project, evidenceIds } = await make();
      const v = new Array<number>(EMBED_DIM).fill(0); v[1] = 1;
      const id = await themes.createTheme({ projectId: project, centroid: v, space: FAKE_SPACE }, [{ evidenceId: evidenceIds[0]!, day: "2026-11-01", sourceKey: "a", sim: 1 }]);
      const other = `other-${rid()}`;
      expect(await themes.getMembers(other, id)).toEqual([]);
      expect(await obs.list(other, id)).toEqual([]);
      expect(await obs.list(project, id)).toEqual([]); // nothing was built for the real theme either
    });
  });
}

async function memWorld() {
  const ledger = memoryLedgerStore(); const project = `test-obs-${rid()}`;
  return { themes: memoryThemeStore(), obs: memoryObservationStore(), project, evidenceIds: await seed(ledger, project) };
}
async function seed(ledger: ReturnType<typeof memoryLedgerStore>, project: string): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < 4; i++) {
    const text = `post ${project} ${i}`;
    const s = await ledger.addSource({ id: newSourceId(), projectId: project, url: `https://x.example/${i}`, sourceType: "fixture", fetchedAt: "2026-11-30T00:00:00Z", language: "en", text, textHash: `h${i}${rid()}`, threadKey: `t${i}${rid()}` });
    out.push((await ledger.addEvidence({ projectId: project, sourceId: s.id, quote: text, kind: "observed", confidence: 0.8, language: "en" })).id);
  }
  return out;
}
obsContract("memory", memWorld);

const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 3 }) : null;
const created: string[] = [];
describe.skipIf(!pool)("observations (postgres)", () => {
  obsContract("pg", async () => {
    const project = `test-obs-${rid()}`; created.push(project);
    return { themes: pgThemeStore(pool!), obs: pgObservationStore(pool!), project, evidenceIds: await seed(pgLedgerStore(pool!) as never, project) };
  });
  afterAll(async () => {
    for (const t of ["theme_observations", "monitor_theme_members", "monitor_themes"]) await pool!.query(`DELETE FROM app.${t} WHERE project_id = ANY($1)`, [created]);
    await pool!.query("DELETE FROM app.evidence WHERE project_id = ANY($1)", [created]);
    await pool!.query("DELETE FROM app.ledger_sources WHERE project_id = ANY($1)", [created]);
    await pool!.end();
  });
});
