// Q3b (#265, arch F3 to F5): an outcome write reveals no more than the team view would. It is refused under 5 distinct owners,
// internal owners do not count, only items made before 00:00 UTC of the call's day count or change, and the reply is a fixed enum.
// In-memory stores and fixed clocks; the Postgres half runs only with DATABASE_URL and the schema migrated through 0052.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setCapabilityOutcome } from "../src/inbox/outcome";
import { OUTCOME_MIN_OWNERS, newInboxId, outcomeCutoff, type GatePayload } from "../src/inbox/schema";
import { isInternalOwnerDefault, memoryInboxStore, type IsInternalOwner } from "../src/inbox/store";

const T0 = new Date("2026-11-16T10:00:00Z");
const NEXT_DAY = new Date("2026-11-17T09:00:00Z");
const request = (topicId = "revenue"): GatePayload => ({
  gate: "capability_request",
  detail: { topic_id: topicId, gap_type: "not_known_yet", widget_group: "none", closest_widget_id: "none", reason: "no_match" },
  resume: { kind: "none", actions: ["dismiss"] },
});
const BUCKET = { topicId: "revenue", gapType: "not_known_yet" } as const;
const set = (outcomes: Parameters<typeof setCapabilityOutcome>[0]["outcomes"], now: Date, outcome = "added") =>
  setCapabilityOutcome({ outcomes, clock: () => now }, { bucket: BUCKET, outcome });

function mk(isInternalOwner?: IsInternalOwner) {
  const owners = new Map<string, string | null>();
  const inbox = memoryInboxStore({ ownerOf: (p) => owners.get(p) ?? null, ...(isInternalOwner ? { isInternalOwner } : {}) });
  let runs = 0;
  /** One project per call; `owner: null` is a project with no projects row (dev, smoke). */
  const open = async (projectId: string, owner: string | null = `own-${projectId}`, now = T0) => {
    owners.set(projectId, owner);
    return (await inbox.open({ projectId, runKind: "chat_capability", runId: `r-${++runs}`, now, ...request() })).id;
  };
  const many = async (n: number, owner: (i: number) => string | null = (i) => `own-${i}`, now = T0) => {
    const out: [string, string][] = [];
    for (let i = 0; i < n; i++) out.push([`proj-${i}`, await open(`proj-${i}`, owner(i), now)]);
    return out;
  };
  const outcomeOf = async (p: string, id: string) => (await inbox.get(p, id))?.outcome;
  return { inbox, open, many, outcomeOf };
}

describe("the outcome threshold", () => {
  it("is 5 distinct owners, and the default rule calls nobody internal", () => {
    expect(OUTCOME_MIN_OWNERS).toBe(5);
    expect(isInternalOwnerDefault("own-0")).toBe(false);
  });

  it("four owners: refused, with no count, and nothing changes; a fifth owner opens it", async () => {
    const m = mk();
    const ids = await m.many(4);
    expect(await set(m.inbox, NEXT_DAY)).toEqual({ ok: false, error: "too_few_owners" });
    for (const [p, id] of ids) expect(await m.inbox.get(p, id)).toMatchObject({ status: "open" });
    for (const [p, id] of ids) expect(await m.outcomeOf(p, id)).toBeUndefined();
    await m.open("proj-4", "own-4");
    expect(await set(m.inbox, NEXT_DAY)).toEqual({ ok: true, result: "applied" });
  });

  it("counts owners, not projects: five projects held by four people are refused", async () => {
    const m = mk();
    const ids = await m.many(5, (i) => `own-${Math.min(i, 3)}`);
    expect(await set(m.inbox, NEXT_DAY)).toEqual({ ok: false, error: "too_few_owners" });
    for (const [p, id] of ids) expect(await m.outcomeOf(p, id)).toBeUndefined();
  });

  it("a project with no owner never counts", async () => {
    const m = mk();
    await m.many(4);
    await m.open("dev-project", null);
    expect(await set(m.inbox, NEXT_DAY)).toEqual({ ok: false, error: "too_few_owners" });
  });

  it("internal owners are left out of the count and out of the write", async () => {
    const internal = (o: string) => o.startsWith("team-");
    const refused = mk(internal);
    await refused.many(5, (i) => (i === 0 ? "team-a" : `own-${i}`));
    expect(await set(refused.inbox, NEXT_DAY)).toEqual({ ok: false, error: "too_few_owners" });

    const m = mk(internal);
    const ids = await m.many(5);
    const ours = await m.open("proj-team", "team-a");
    expect(await set(m.inbox, NEXT_DAY)).toEqual({ ok: true, result: "applied" });
    for (const [p, id] of ids) expect(await m.outcomeOf(p, id)).toBe("added");
    expect(await m.inbox.get("proj-team", ours)).toMatchObject({ status: "open" });
    expect(await m.outcomeOf("proj-team", ours)).toBeUndefined();
  });

  it("items made today count for nothing and are left alone: the cut-off is 00:00 UTC of the call's day", async () => {
    const m = mk();
    expect(outcomeCutoff(NEXT_DAY)).toEqual(new Date("2026-11-17T00:00:00Z"));
    const ids = await m.many(5);
    expect(await set(m.inbox, new Date("2026-11-16T23:59:00Z"))).toEqual({ ok: false, error: "too_few_owners" });
    const today = await m.open("proj-today", "own-today", new Date("2026-11-17T00:00:00Z"));
    expect(await set(m.inbox, NEXT_DAY)).toEqual({ ok: true, result: "applied" });
    for (const [p, id] of ids) expect(await m.outcomeOf(p, id)).toBe("added");
    expect(await m.outcomeOf("proj-today", today)).toBeUndefined();
  });

  it("every reply is one of three fixed shapes and holds no number", async () => {
    const m = mk();
    const replies = [await set(m.inbox, NEXT_DAY), await set(m.inbox, NEXT_DAY, "nope")];
    await m.many(7);
    replies.push(await set(m.inbox, NEXT_DAY, "seen"));
    expect(replies).toEqual([{ ok: false, error: "too_few_owners" }, { ok: false, error: "bad_input" }, { ok: true, result: "applied" }]);
    for (const r of replies) expect(JSON.stringify(r)).not.toMatch(/\d/);
  });
});

const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 2 }) : null;
// The bucket write on Postgres is the shared contract in inbox-capability-contract.ts (run by inbox-capability-pg.test.ts); only the
// 0052 CHECK, which the store's own parse would hide, stays here. Its rows have no projects row and are cleared by prefix.
const PREFIX = "pgtest-outthr-";
const TOPIC = "traffic";
const clear = async () => { await pool!.query("DELETE FROM app.inbox_items WHERE project_id LIKE $1", [`${PREFIX}%`]); };
if (pool) { beforeAll(clear); afterAll(async () => { await clear(); await pool.end(); }); }

describe.skipIf(!pool)("outcome threshold in Postgres (needs DATABASE_URL and the schema migrated through 0052)", () => {
  let runs = 0;
  it("the 0052 CHECK refuses a free topic and an extra key, and accepts the closed detail", async () => {
    const ins = (detail: object) => pool!.query(
      "INSERT INTO app.inbox_items (id, project_id, gate, detail, resume, run_kind, run_id, created_at, expires_at) VALUES ($1,$2,'capability_request',$3::jsonb,$4::jsonb,'x',$5,now(),now())",
      [newInboxId(), `${PREFIX}chk`, JSON.stringify(detail), JSON.stringify({ kind: "none", actions: ["dismiss"] }), `r-${++runs}`],
    );
    const d = request(TOPIC).detail;
    await expect(ins({ ...d, topic_id: "vegan-dog-treats" })).rejects.toThrow();
    await expect(ins({ ...d, note: "x" })).rejects.toThrow();
    await expect(ins({ ...d, topic_id: null })).rejects.toThrow();
    await expect(ins({})).rejects.toThrow();
    await expect(ins(d)).resolves.toBeTruthy();
  });
});
