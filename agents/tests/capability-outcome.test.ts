// Q3 (#265): a request to the team never expires and only Wisentry sets its outcome, one enum per bucket of open requests.
// In-memory stores and a fixed clock; the Postgres half runs only with DATABASE_URL and the schema migrated through 0051.
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setCapabilityOutcome } from "../src/inbox/outcome";
import { CAPABILITY_OUTCOMES, newInboxId, type GatePayload } from "../src/inbox/schema";
import { decideItem, reapInbox } from "../src/inbox/service";
import { memoryInboxStore, pgInboxStore } from "../src/inbox/store";
import { inboxView } from "../src/inbox/view";
import { memoryInsightStore } from "../src/insights/store";
import { memorySpendStore } from "../src/spend/store";

const T0 = new Date("2026-11-16T10:00:00Z");
const LATER = new Date(T0.getTime() + 8 * 24 * 3600_000);
const CANARY = "CANARY-founder-ask-9c2e";

const request = (topicId = "pricing", widgetGroup = "none"): GatePayload => ({
  gate: "capability_request",
  detail: { topic_id: topicId, gap_type: "not_known_yet", widget_group: widgetGroup, closest_widget_id: "none", reason: "no_match" },
  resume: { kind: "none", actions: ["dismiss"] },
});
const quote: GatePayload = { gate: "quote", detail: { usd: 0.3 }, resume: { kind: "workflow", workflowId: "insightExplore", runId: "wf-1", stepId: "quote", actions: ["approve", "decline"] } };
const BUCKET = { topicId: "pricing", gapType: "not_known_yet", widgetGroup: "none" } as const;

function mk() {
  const inbox = memoryInboxStore();
  let runs = 0;
  const open = async (p: GatePayload, projectId = "proj-a", runKind = "chat_capability") =>
    (await inbox.open({ projectId, runKind, runId: `r-${++runs}`, now: T0, ...p })).id;
  const deps = (now: Date) => ({ inbox, insights: memoryInsightStore(), spend: memorySpendStore(), caps: { projectUsd: 5, totalUsd: 50 }, clock: () => now, resumeWorkflow: async () => {} });
  return { inbox, open, deps };
}

describe("a request to the team does not expire", () => {
  it("the reaper, 8 days on, leaves a capability_request open and still expires a quote", async () => {
    const m = mk();
    const req = await m.open(request());
    const q = await m.open(quote, "proj-a", "insight_explore");
    const r = await reapInbox(m.deps(LATER));
    expect(r.expired).toBe(1);
    expect((await m.inbox.get("proj-a", req))?.status).toBe("open");
    expect((await m.inbox.get("proj-a", q))?.status).toBe("expired");
  });

  it("the founder can still withdraw it after 8 days; a quote that old is closed", async () => {
    const m = mk();
    const req = await m.open(request());
    const q = await m.open(quote, "proj-a", "insight_explore");
    expect(await decideItem(m.deps(LATER), { projectId: "proj-a", userId: "alice", id: req, action: "dismiss" })).toEqual({ ok: true, status: "declined" });
    expect(await decideItem(m.deps(LATER), { projectId: "proj-a", userId: "alice", id: q, action: "approve" })).toEqual({ ok: false, error: "not_open" });
  });
});

describe("setCapabilityOutcome: one enum per bucket, set by Wisentry only", () => {
  it("updates only open requests in the bucket, across projects, and returns a count only", async () => {
    const m = mk();
    const a = await m.open(request(), "proj-a");
    const b = await m.open(request(), "proj-b");
    const otherTopic = await m.open(request("revenue"), "proj-a");
    const otherGroup = await m.open(request("pricing", "cited"), "proj-c");
    const withdrawn = await m.open(request(), "proj-d");
    await m.inbox.decide("proj-d", withdrawn, "declined", "dora", T0);
    const r = await setCapabilityOutcome({ outcomes: m.inbox, clock: () => LATER }, { bucket: BUCKET, outcome: "added" });
    expect(r).toEqual({ ok: true, updated: 2 });
    for (const [p, id] of [["proj-a", a], ["proj-b", b]] as const)
      expect(await m.inbox.get(p, id)).toMatchObject({ status: "approved", outcome: "added", decidedBy: "system", decidedAt: LATER, outcomeAt: LATER });
    expect(await m.inbox.get("proj-a", otherTopic)).toMatchObject({ status: "open" });
    expect((await m.inbox.get("proj-a", otherTopic))?.outcome).toBeUndefined();
    expect((await m.inbox.get("proj-c", otherGroup))?.outcome).toBeUndefined();
    expect(await m.inbox.get("proj-d", withdrawn)).toMatchObject({ status: "declined", decidedBy: "dora" });
  });

  it("maps each outcome: seen keeps it open, not_planned closes it as cancelled, added as approved", async () => {
    const m = mk();
    const id = await m.open(request());
    await setCapabilityOutcome({ outcomes: m.inbox, clock: () => T0 }, { bucket: BUCKET, outcome: "seen" });
    expect(await m.inbox.get("proj-a", id)).toMatchObject({ status: "open", outcome: "seen" });
    await setCapabilityOutcome({ outcomes: m.inbox, clock: () => LATER }, { bucket: BUCKET, outcome: "not_planned" });
    expect(await m.inbox.get("proj-a", id)).toMatchObject({ status: "cancelled", outcome: "not_planned", decidedAt: LATER });
    // closed now, so a later outcome on the same bucket leaves it alone
    expect(await setCapabilityOutcome({ outcomes: m.inbox, clock: () => LATER }, { bucket: BUCKET, outcome: "added" })).toEqual({ ok: true, updated: 0 });
  });

  it("never touches another gate, even one with the same detail keys", async () => {
    const m = mk();
    const fake = await m.open({ ...request(), gate: "alert", resume: { kind: "none", actions: ["acknowledge", "dismiss"] } }, "proj-a", "monitor_alert");
    expect(await setCapabilityOutcome({ outcomes: m.inbox, clock: () => T0 }, { bucket: BUCKET, outcome: "added" })).toEqual({ ok: true, updated: 0 });
    expect(await m.inbox.get("proj-a", fake)).toMatchObject({ status: "open" });
  });

  it("the founder's list reads decidedBy wisentry and the outcome enum, for every outcome", async () => {
    for (const outcome of CAPABILITY_OUTCOMES) {
      const m = mk();
      await m.open(request());
      await setCapabilityOutcome({ outcomes: m.inbox, clock: () => T0 }, { bucket: BUCKET, outcome });
      const [row] = await inboxView(m.deps(T0), await m.inbox.list("proj-a"), { userId: "alice", projectId: "proj-a" });
      expect(row).toMatchObject({ outcome, decidedBy: "wisentry" });
    }
  });

  it("an item with no outcome carries no outcome field", async () => {
    const m = mk();
    await m.open(request());
    const [row] = await inboxView(m.deps(T0), await m.inbox.list("proj-a"), { userId: "alice", projectId: "proj-a" });
    expect(row).not.toHaveProperty("outcome");
    expect(row).not.toHaveProperty("decidedBy");
  });

  it("rejects any outcome outside the enum, free text, a project id or an extra field, and changes nothing", async () => {
    const m = mk();
    const id = await m.open(request());
    const bad: unknown[] = [
      { bucket: BUCKET, outcome: "done" },
      { bucket: BUCKET, outcome: CANARY },
      { bucket: BUCKET, outcome: "added", note: CANARY },
      { bucket: { ...BUCKET, projectId: "proj-a" }, outcome: "added" },
      { bucket: { ...BUCKET, topicId: CANARY }, outcome: "added" },
      { bucket: { ...BUCKET, gapType: "other" }, outcome: "added" },
      { bucket: { ...BUCKET, widgetGroup: "nope" }, outcome: "added" },
      null,
    ];
    for (const input of bad) expect(await setCapabilityOutcome({ outcomes: m.inbox, clock: () => T0 }, input)).toEqual({ ok: false, error: "bad_input" });
    expect(await m.inbox.get("proj-a", id)).toMatchObject({ status: "open" });
    expect((await m.inbox.get("proj-a", id))?.outcome).toBeUndefined();
  });
});

const sql = readFileSync(new URL("../migrations/0051_inbox_capability_outcome.sql", import.meta.url), "utf8");
describe("migration 0051_inbox_capability_outcome", () => {
  it("adds outcome and outcome_at idempotently, with a CHECK on exactly the enum and the gate", () => {
    expect(sql).toMatch(/ALTER TABLE app\.inbox_items ADD COLUMN IF NOT EXISTS outcome text;/);
    expect(sql).toMatch(/ALTER TABLE app\.inbox_items ADD COLUMN IF NOT EXISTS outcome_at timestamptz;/);
    expect(sql).toMatch(/DROP CONSTRAINT IF EXISTS inbox_items_outcome_check;/);
    const m = sql.match(/gate = 'capability_request' AND outcome IN \(([^)]*)\)/);
    expect(m?.[1]!.split(",").map((s) => s.trim().replace(/'/g, ""))).toEqual([...CAPABILITY_OUTCOMES]);
  });
});

const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 2 }) : null;
const PREFIX = "pgtest-outcome-";
const clear = async () => { await pool!.query("DELETE FROM app.inbox_items WHERE project_id LIKE $1", [`${PREFIX}%`]); };
if (pool) { beforeAll(clear); afterAll(async () => { await clear(); await pool.end(); }); }

describe.skipIf(!pool)("capability outcome in Postgres (needs DATABASE_URL and the schema migrated through 0051)", () => {
  // A bucket no other test uses, so the cross-project update never touches another row.
  const topic = `pgt${Math.random().toString(36).slice(2, 10)}`;
  it("expireDue skips a request and the bucket update sets the outcome", async () => {
    const store = pgInboxStore(pool!);
    const { id } = await store.open({ projectId: `${PREFIX}p1`, runKind: "chat_capability", runId: `r-${topic}`, now: T0, ...request(topic) });
    await store.expireDue(LATER);
    expect((await store.get(`${PREFIX}p1`, id))?.status).toBe("open");
    expect(await store.setOutcomeForBucket({ ...BUCKET, topicId: topic }, "added", LATER)).toBe(1);
    expect(await store.get(`${PREFIX}p1`, id)).toMatchObject({ status: "approved", outcome: "added", decidedBy: "system" });
  });
  it("the CHECK refuses an outcome on another gate and a value outside the enum", async () => {
    const ins = (gate: string, outcome: string) => pool!.query(
      "INSERT INTO app.inbox_items (id, project_id, gate, detail, resume, run_kind, run_id, created_at, expires_at, outcome) VALUES ($1,$2,$3,'{}'::jsonb,$4::jsonb,'x',$5,now(),now(),$6)",
      [newInboxId(), `${PREFIX}p2`, gate, JSON.stringify({ kind: "none", actions: ["dismiss"] }), `r-${gate}-${outcome}`, outcome],
    );
    await expect(ins("quote", "added")).rejects.toThrow();
    await expect(ins("capability_request", "done")).rejects.toThrow();
  });
});
