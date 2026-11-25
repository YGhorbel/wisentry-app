// Q3 loop without a route: scripts/capability-team.ts lists the cross-project capability-miss buckets that reach the owner threshold
// and sets one outcome enum on a bucket of capability requests. Memory stores and a fixed clock; the Postgres half runs only with
// DATABASE_URL and the schema migrated through 0052. Every pg row uses a pgtest-capteam- project id and a day in 2001.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { main, type Deps, type TeamStores } from "../scripts/capability-team";
import { CROSS_PROJECT_MIN, type MissInput } from "../src/capability/schema";
import { createMemoryCapabilityMissStore } from "../src/capability/store-memory";
import { createPgCapabilityMissStore } from "../src/capability/store-pg";
import type { CapabilityMissStore } from "../src/capability/store";
import type { GatePayload } from "../src/inbox/schema";
import { memoryInboxStore, pgInboxStore } from "../src/inbox/store";

const NOW = new Date("2026-11-20T12:00:00Z");
const DAY = new Date("2026-11-18T09:00:00Z");
const OWNER = "CANARY-owner-7f3a";
const PROJECT = "CANARY-proj-51d0";
const SHOWN: MissInput = { widgetGroup: "cited", closestWidgetId: "citations", reason: "no_match" };
const HIDDEN: MissInput = { widgetGroup: "customers", closestWidgetId: "persona-cards", reason: "not_showable" };
const request = (topicId = "revenue"): GatePayload => ({
  gate: "capability_request",
  detail: { topic_id: topicId, gap_type: "not_known_yet", widget_group: "none", closest_widget_id: "none", reason: "no_match" },
  resume: { kind: "none", actions: ["dismiss"] },
});

/** Memory stores that share one owner map: `own` gives a project its owner, as an app.projects row would. */
function memory() {
  const owners = new Map<string, string>();
  const ownerOf = (p: string) => owners.get(p) ?? null;
  return { owners, misses: createMemoryCapabilityMissStore({ ownerOf }), inbox: memoryInboxStore({ ownerOf }) };
}

type Run = { code: number; out: string; err: string; opened: string[]; closed: number; text: string };
async function run(argv: string[], stores: Omit<TeamStores, "close"> | null, env: Record<string, string | undefined> = { DATABASE_URL: "postgresql://x" }): Promise<Run> {
  const out: string[] = [];
  const err: string[] = [];
  const opened: string[] = [];
  let closed = 0;
  const deps: Deps = {
    openStores: (url) => {
      opened.push(url);
      if (!stores) throw new Error("no stores in this test");
      return { ...stores, close: async () => { closed++; } };
    },
    out: (s) => out.push(s), err: (s) => err.push(s), now: () => NOW,
  };
  const code = await main(argv, env, deps);
  return { code, out: out.join("\n"), err: err.join("\n"), opened, closed, text: [...out, ...err].join("\n") };
}

/** Five owners on SHOWN (one miss each) and four owners on HIDDEN (nine misses each, so its n is 36 and its owners 4). */
async function seed(m: ReturnType<typeof memory>) {
  for (let i = 0; i < CROSS_PROJECT_MIN; i++) {
    m.owners.set(`${PROJECT}-${i}`, `${OWNER}-${i}`);
    await m.misses.record(`${PROJECT}-${i}`, SHOWN, DAY);
  }
  for (let i = 0; i < CROSS_PROJECT_MIN - 1; i++) for (let k = 0; k < 9; k++) await m.misses.record(`${PROJECT}-${i}`, HIDDEN, DAY);
}

describe("capability-team list", () => {
  it("prints only the buckets at or over the owner threshold, as ids, enums, a day and counts", async () => {
    const m = memory();
    await seed(m);
    const r = await run(["list"], { misses: m.misses, outcomes: m.inbox });
    expect(r.code).toBe(0);
    expect(r.out).toContain("day=2026-11-18 group=cited widget=citations reason=no_match owners=5 n=5");
    expect(r.out.split("\n").filter((l) => l.startsWith("day="))).toHaveLength(1);
    expect(r.opened).toEqual(["postgresql://x"]);
    expect(r.closed).toBe(1);
  });

  it("leaks nothing of a bucket under the threshold: no ids, no counts, no owner or project id", async () => {
    const m = memory();
    await seed(m);
    const r = await run(["list", "--days", "7"], { misses: m.misses, outcomes: m.inbox });
    for (const s of ["customers", "persona-cards", "not_showable", "36", "owners=4", OWNER, PROJECT, "hidden", "below"]) expect(r.text).not.toContain(s);
  });

  it("drops a below-threshold bucket even when a store hands one back", async () => {
    const leaky: CapabilityMissStore = {
      ...createMemoryCapabilityMissStore(),
      crossProject: async () => [
        { ...HIDDEN, day: "2026-11-18", n: 36, owners: CROSS_PROJECT_MIN - 1 },
        { ...SHOWN, day: "2026-11-18", n: 7, owners: CROSS_PROJECT_MIN },
      ],
    };
    const r = await run(["list"], { misses: leaky, outcomes: memory().inbox });
    expect(r.code).toBe(0);
    expect(r.out).toContain("group=cited widget=citations reason=no_match owners=5 n=7");
    for (const s of ["customers", "persona-cards", "36", "owners=4"]) expect(r.text).not.toContain(s);
  });

  it("asks the store for the last --days UTC days at the shared threshold", async () => {
    const calls: unknown[][] = [];
    const spy: CapabilityMissStore = { ...createMemoryCapabilityMissStore(), crossProject: async (...a) => { calls.push(a); return []; } };
    const r = await run(["list", "--days", "3"], { misses: spy, outcomes: memory().inbox });
    expect(r.code).toBe(0);
    expect(calls).toEqual([[{ from: "2026-11-18", to: "2026-11-20" }, CROSS_PROJECT_MIN]]);
    expect(r.out).toBe("capability-team: no bucket at the owner threshold");
  });
});

describe("capability-team list --topics", () => {
  /** Five owners ask for `revenue`, four for `why` (one of them three times): only `revenue` may show. */
  async function seedTopics(m: ReturnType<typeof memory>) {
    let runs = 0;
    for (let i = 0; i < CROSS_PROJECT_MIN; i++) {
      const p = `${PROJECT}-${i}`;
      m.owners.set(p, `${OWNER}-${i}`);
      await m.inbox.open({ projectId: p, runKind: "chat_capability", runId: `r-${++runs}`, now: DAY, ...request() });
      if (i > 0) for (let k = 0; k < (i === 1 ? 3 : 1); k++) await m.inbox.open({ projectId: p, runKind: "chat_capability", runId: `r-${++runs}`, now: DAY, ...request("why") });
    }
  }

  it("prints the gap type, the topic id and the owner count of each topic bucket at the threshold, and nothing else", async () => {
    const m = memory();
    await seedTopics(m);
    const r = await run(["list", "--topics"], { misses: m.misses, outcomes: m.inbox });
    expect(r.code).toBe(0);
    expect(r.out).toBe("gap=not_known_yet topic=revenue owners=5");
    for (const s of ["why", "owners=4", "n=", "day=", OWNER, PROJECT, "inb_"]) expect(r.text).not.toContain(s);
    expect(r.closed).toBe(1);
  });

  it("drops a store's below-threshold, free-text or out-of-enum bucket", async () => {
    const leaky = {
      ...memory().inbox,
      topicBuckets: async () => [
        { topicId: "why", gapType: "not_known_yet", owners: CROSS_PROJECT_MIN - 1 },
        { topicId: "CANARY-topic", gapType: "not_known_yet", owners: 9 },
        { topicId: "traffic", gapType: "CANARY-gap", owners: 9 },
        { topicId: "traffic", gapType: "not_known_yet", owners: 5.5 },
        { topicId: "revenue", gapType: "not_known_yet", owners: 6 },
      ],
    };
    const r = await run(["list", "--topics"], { misses: createMemoryCapabilityMissStore(), outcomes: leaky });
    expect(r.code).toBe(0);
    expect(r.out).toBe("gap=not_known_yet topic=revenue owners=6");
    for (const s of ["CANARY", "why", "traffic", "owners=4", "5.5"]) expect(r.text).not.toContain(s);
  });

  it("asks the store for the --days whole UTC days before today at the shared threshold, and says so when nothing is there", async () => {
    const calls: unknown[][] = [];
    const spy = { ...memory().inbox, topicBuckets: async (...a: unknown[]) => { calls.push(a); return []; } };
    const r = await run(["list", "--topics", "--days", "3"], { misses: createMemoryCapabilityMissStore(), outcomes: spy });
    expect(r.code).toBe(0);
    expect(calls).toEqual([[{ since: new Date("2026-11-17T00:00:00Z"), now: NOW }, CROSS_PROJECT_MIN]]);
    expect(r.out).toBe("capability-team: no bucket at the owner threshold");
  });

  it("a store failure prints the fixed line and exits 1", async () => {
    const broken = { ...memory().inbox, topicBuckets: async () => { throw new Error(`boom ${OWNER}`); } };
    const r = await run(["list", "--topics"], { misses: createMemoryCapabilityMissStore(), outcomes: broken });
    expect(r.code).toBe(1);
    expect(r.err).toBe("capability-team: failed (could not read or write the capability tables)");
    expect(r.text).not.toContain(OWNER);
  });

  it("rejects --topics with a value or on outcome, without echo and before opening the database", async () => {
    for (const argv of [["list", "--topics=CANARY-x"], ["outcome", "--topics", "--topic", "revenue", "--outcome", "seen"], ["list", "--topics", "--days", "CANARY-9"]]) {
      const r = await run(argv, null);
      expect(r.code).toBe(2);
      expect(r.err).toMatch(/^usage: capability-team list \[--days 1-90\] \[--topics\]/);
      expect(r.text).not.toContain("CANARY");
      expect(r.opened).toEqual([]);
    }
  });
});

describe("capability-team outcome", () => {
  it("sets the outcome on a bucket of five owners and prints the fixed result only", async () => {
    const m = memory();
    const ids: [string, string][] = [];
    for (let i = 0; i < CROSS_PROJECT_MIN; i++) {
      const p = `${PROJECT}-${i}`;
      m.owners.set(p, `${OWNER}-${i}`);
      ids.push([p, (await m.inbox.open({ projectId: p, runKind: "chat_capability", runId: `r-${i}`, now: DAY, ...request() })).id]);
    }
    const r = await run(["outcome", "--topic", "revenue", "--outcome", "added"], { misses: m.misses, outcomes: m.inbox });
    expect(r.code).toBe(0);
    expect(r.out).toBe("capability-team: outcome result=applied");
    for (const [p, id] of ids) expect((await m.inbox.get(p, id))?.outcome).toBe("added");
    expect(r.closed).toBe(1);
  });

  it("a bucket under the threshold is refused with the fixed error and no number", async () => {
    const m = memory();
    for (let i = 0; i < CROSS_PROJECT_MIN - 1; i++) {
      m.owners.set(`${PROJECT}-${i}`, `${OWNER}-${i}`);
      await m.inbox.open({ projectId: `${PROJECT}-${i}`, runKind: "chat_capability", runId: `r-${i}`, now: DAY, ...request() });
    }
    const r = await run(["outcome", "--topic", "revenue", "--outcome", "seen"], { misses: m.misses, outcomes: m.inbox });
    expect(r.code).toBe(1);
    expect(r.out).toBe("capability-team: outcome result=too_few_owners");
    expect(r.text).not.toMatch(/\d/);
  });

  it("rejects an outcome outside the enum, a free topic and a bad gap type before opening the database, without echoing them", async () => {
    const writes: unknown[] = [];
    const outcomes: TeamStores["outcomes"] = { setOutcomeForBucket: async (...a) => { writes.push(a); return "applied"; }, topicBuckets: async () => [] };
    for (const argv of [
      ["outcome", "--topic", "revenue", "--outcome", "done"],
      ["outcome", "--topic", "revenue", "--outcome", "CANARY-free-text"],
      ["outcome", "--topic", "CANARY-topic", "--outcome", "added"],
      ["outcome", "--topic", "revenue", "--outcome", "added", "--gap-type", "other"],
    ]) {
      const r = await run(argv, { misses: createMemoryCapabilityMissStore(), outcomes });
      expect(r.code).toBe(2);
      expect(r.err).toMatch(/^usage: capability-team/);
      expect(r.text).not.toContain("CANARY");
      expect(r.text).not.toContain("done");
      expect(r.opened).toEqual([]);
    }
    expect(writes).toEqual([]);
  });
});

describe("capability-team usage", () => {
  it("prints the usage text and exits 2 when args are missing or unknown", async () => {
    for (const argv of [[], ["outcome"], ["outcome", "--topic", "revenue"], ["outcome", "--outcome", "added"], ["list", "--days", "0"], ["list", "--days", "91"], ["drop"], ["list", "--project", "p"]]) {
      const r = await run(argv, null);
      expect(r.code).toBe(2);
      expect(r.err).toMatch(/^usage: capability-team list \[--days 1-90\]/);
      expect(r.err).toContain("seen|not_planned|added");
      expect(r.opened).toEqual([]);
    }
  });

  it("needs DATABASE_URL", async () => {
    const r = await run(["list"], null, {});
    expect(r.code).toBe(2);
    expect(r.err).toBe("DATABASE_URL is required");
    expect(r.opened).toEqual([]);
  });

  it("a store failure prints a fixed line, exits 1 and still closes", async () => {
    const broken: CapabilityMissStore = { ...createMemoryCapabilityMissStore(), crossProject: async () => { throw new Error(`boom ${OWNER}`); } };
    const r = await run(["list"], { misses: broken, outcomes: memory().inbox });
    expect(r.code).toBe(1);
    expect(r.err).toBe("capability-team: failed (could not read or write the capability tables)");
    expect(r.text).not.toContain(OWNER);
    expect(r.closed).toBe(1);
  });
});

const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 2 }) : null;
const PREFIX = "pgtest-capteam-";
const OLD_DAY = new Date("2001-04-09T09:00:00Z");
const OLD_NOW = new Date("2001-04-10T12:00:00Z");
const clear = async () => {
  await pool!.query("DELETE FROM app.capability_misses WHERE project_id LIKE $1", [`${PREFIX}%`]);
  await pool!.query("DELETE FROM app.inbox_items WHERE project_id LIKE $1", [`${PREFIX}%`]);
  await pool!.query("DELETE FROM app.projects WHERE id LIKE $1", [`${PREFIX}%`]);
};
if (pool) { beforeAll(clear); afterAll(async () => { await clear(); await pool.end(); }); }

describe.skipIf(!pool)("capability-team on Postgres (needs DATABASE_URL and the schema migrated through 0052)", () => {
  it("lists the bucket of five owners, hides the one of four, and sets an outcome on the requests", async () => {
    // Every project here starts with pgtest-, which the Q2 default leaves out of crossProject, so this store narrows the prefix.
    const misses = createPgCapabilityMissStore(pool!, { internalProjectPrefix: `${PREFIX}pgtest-` });
    const inbox = pgInboxStore(pool!);
    for (let i = 0; i < CROSS_PROJECT_MIN; i++) {
      const p = `${PREFIX}${i}`;
      await pool!.query("INSERT INTO app.projects (id, owner_user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [p, `${PREFIX}owner-${i}`]);
      await misses.record(p, SHOWN, OLD_DAY);
      if (i > 0) await misses.record(p, HIDDEN, OLD_DAY);
      await inbox.open({ projectId: p, runKind: "chat_capability", runId: `r-${i}`, now: OLD_DAY, ...request("why") });
    }
    const out: string[] = [];
    const deps: Deps = { openStores: () => ({ misses, outcomes: inbox, close: async () => {} }), out: (s) => out.push(s), err: (s) => out.push(s), now: () => OLD_NOW };
    expect(await main(["list", "--days", "2"], { DATABASE_URL: url }, deps)).toBe(0);
    expect(out).toEqual(["day=2001-04-09 group=cited widget=citations reason=no_match owners=5 n=5"]);
    out.length = 0;
    expect(await main(["list", "--topics", "--days", "2"], { DATABASE_URL: url }, deps)).toBe(0);
    expect(out).toEqual(["gap=not_known_yet topic=why owners=5"]);
    out.length = 0;
    expect(await main(["outcome", "--topic", "why", "--outcome", "seen"], { DATABASE_URL: url }, deps)).toBe(0);
    expect(out).toEqual(["capability-team: outcome result=applied"]);
    const r = await pool!.query("SELECT DISTINCT outcome FROM app.inbox_items WHERE project_id LIKE $1", [`${PREFIX}%`]);
    expect(r.rows).toEqual([{ outcome: "seen" }]);
  });
});
