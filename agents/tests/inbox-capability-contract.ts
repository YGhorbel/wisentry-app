// Founder chat step 2: one contract for the capability_request path of every InboxStore & OutcomeStore, run on the memory store
// (inbox-capability.test.ts) and on Postgres (inbox-capability-pg.test.ts). Not a test file on its own. Every item is made in April 2001,
// so the bucket cut-off and expireDue never reach another file's rows; each case uses fresh project ids from `project()`; `reset` clears them.
// `store` is read on every call, so a target may swap it in `reset`. `own` gives a project its owner (an app.projects row).
import { afterEach, describe, expect, it } from "vitest";
import type { GatePayload } from "../src/inbox/schema";
import type { InboxStore, IsInternalOwner, OutcomeStore, OutcomeTopicStore } from "../src/inbox/store";

type Store = InboxStore & OutcomeStore & OutcomeTopicStore;
export type InboxContractTarget = {
  store: Store;
  project: (tag: string) => string;
  /** Gives the project an owner. A project never given one has no owner and never counts. */
  own: (projectId: string, ownerUserId: string) => Promise<void>;
  /** A store on the same rows whose internal-owner rule is `isInternal`. It may switch `store`'s rule too; `reset` restores the default. */
  withInternal: (isInternal: IsInternalOwner) => Store;
  reset: () => Promise<void>;
};

const DAY = 24 * 3600_000;
const at = (day: number, h = 10) => new Date(Date.UTC(2001, 3, day, h));
const T0 = at(2);
const NEXT_DAY = at(3, 9);
const TOPIC = "other";
const request = (topic = TOPIC): GatePayload => ({
  gate: "capability_request",
  detail: { topic_id: topic, gap_type: "not_known_yet", widget_group: "none", closest_widget_id: "none", reason: "no_match" },
  resume: { kind: "none", actions: ["dismiss"] },
});
const quote: GatePayload = { gate: "quote", detail: { calls: 3, usd: 0.1 }, resume: { kind: "none", actions: ["approve", "decline"] } };
const BUCKET = { topicId: TOPIC, gapType: "not_known_yet" } as const;
/** The `list --topics` window: April 2001 up to NEXT_DAY, so no other file's 2001 rows (the script test uses April 9) fall in it. */
const WINDOW = { since: at(1, 0), now: NEXT_DAY };

export function runInboxCapabilityContract(name: string, make: () => InboxContractTarget | null) {
  const t = make();
  describe.skipIf(!t)(`InboxStore capability_request contract: ${name}`, () => {
    // describe.skipIf still runs this body when t is null, so read t lazily, only inside hooks and tests.
    const store = (): Store => t!.store;
    afterEach(async () => { await t!.reset(); });
    let runs = 0;
    /** One request in a fresh project held by `owner` (null: a project with no owner). Returns [projectId, itemId]. */
    const ask = async (tag: string, owner: string | null, now = T0, s: Store = store(), topic = TOPIC) => {
      const p = t!.project(tag);
      if (owner) await t!.own(p, owner);
      return [p, (await s.open({ projectId: p, runKind: "chat_capability", runId: `call-${++runs}`, now, ...request(topic) })).id] as const;
    };
    const many = async (n: number, owner: (i: number) => string | null = (i) => `own-${i}`, s?: Store) => {
      const out: (readonly [string, string])[] = [];
      for (let i = 0; i < n; i++) out.push(await ask(`p${i}`, owner(i), T0, s));
      return out;
    };

    it("a replayed approval (same tool call id) returns the first item; another call opens a second one", async () => {
      const p = t!.project("replay");
      const open = (runId: string) => store().open({ projectId: p, runKind: "chat_capability", runId, now: T0, ...request() });
      const a = await open("call-a");
      expect(a.created).toBe(true);
      expect(await open("call-a")).toEqual({ id: a.id, created: false });
      expect((await open("call-b")).created).toBe(true);
      expect((await store().list(p)).map((i) => i.runId)).toEqual(["call-a", "call-b"]);
      expect(await store().get(p, a.id)).toMatchObject({ gate: "capability_request", status: "open", detail: request().detail, createdAt: T0 });
    });

    it("refuses a detail that is not the closed ids-and-enums shape, and writes nothing", async () => {
      const p = t!.project("closed");
      const d = request().detail;
      const open = (detail: object, runId: string) => store().open({ projectId: p, runKind: "chat_capability", runId, now: T0, ...request(), detail: detail as never });
      await expect(open({ ...d, topic_id: "vegan-dog-treats" }, "r1")).rejects.toThrow();
      await expect(open({ ...d, note: "my idea" }, "r2")).rejects.toThrow();
      await expect(open({ ...d, gap_type: "other" }, "r3")).rejects.toThrow();
      await expect(open({}, "r4")).rejects.toThrow();
      expect(await store().list(p)).toEqual([]);
    });

    it("expireDue never closes a request, and closes a quote made at the same time", async () => {
      const [p, req] = await ask("ttl", null);
      const q = (await store().open({ projectId: p, runKind: "report", runId: "q1", now: T0, ...quote })).id;
      const due = await store().expireDue(new Date(T0.getTime() + 8 * DAY));
      expect(due.filter((i) => i.projectId === p).map((i) => i.id)).toEqual([q]);
      expect((await store().list(p, "open")).map((i) => i.id)).toEqual([req]);
      expect((await store().list(p, "expired")).map((i) => i.id)).toEqual([q]);
    });

    it("four owners: too_few and nothing changes; a fifth owner applies `added` as approved by the system", async () => {
      const ids = await many(4);
      expect(await store().setOutcomeForBucket(BUCKET, "added", NEXT_DAY)).toBe("too_few");
      for (const [p, id] of ids) expect((await store().get(p, id))?.outcome).toBeUndefined();
      ids.push(await ask("p4", "own-4"));
      expect(await store().setOutcomeForBucket(BUCKET, "added", NEXT_DAY)).toBe("applied");
      for (const [p, id] of ids) expect(await store().get(p, id)).toMatchObject({ status: "approved", outcome: "added", outcomeAt: NEXT_DAY, decidedAt: NEXT_DAY, decidedBy: "system" });
    });

    it("`not_planned` closes as cancelled; `seen` keeps the item open with no decided time", async () => {
      const ids = await many(5);
      expect(await store().setOutcomeForBucket(BUCKET, "seen", NEXT_DAY)).toBe("applied");
      const [p, id] = ids[0]!;
      const seen = await store().get(p, id);
      expect(seen).toMatchObject({ status: "open", outcome: "seen", outcomeAt: NEXT_DAY, decidedBy: "system" });
      expect(seen?.decidedAt).toBeUndefined();
      expect(await store().setOutcomeForBucket(BUCKET, "not_planned", NEXT_DAY)).toBe("applied");
      expect(await store().get(p, id)).toMatchObject({ status: "cancelled", outcome: "not_planned", decidedAt: NEXT_DAY });
    });

    it("counts owners, not projects, and never a project with no owner", async () => {
      await many(5, (i) => `own-${Math.min(i, 3)}`);
      const [up, unowned] = await ask("dev", null);
      expect(await store().setOutcomeForBucket(BUCKET, "added", NEXT_DAY)).toBe("too_few");
      await ask("p5", "own-5");
      expect(await store().setOutcomeForBucket(BUCKET, "added", NEXT_DAY)).toBe("applied");
      expect(await store().get(up, unowned)).toMatchObject({ status: "open" });
      expect((await store().get(up, unowned))?.outcome).toBeUndefined();
    });

    it("leaves internal owners out of the count and out of the write", async () => {
      const strict = t!.withInternal((o) => o.startsWith("team-"));
      const ids = await many(4, (i) => `own-${i}`, strict);
      const [tp, ours] = await ask("team", "team-a", T0, strict);
      expect(await strict.setOutcomeForBucket(BUCKET, "added", NEXT_DAY)).toBe("too_few");
      ids.push(await ask("p4", "own-4", T0, strict));
      expect(await strict.setOutcomeForBucket(BUCKET, "added", NEXT_DAY)).toBe("applied");
      for (const [p, id] of ids) expect((await strict.get(p, id))?.outcome).toBe("added");
      expect(await strict.get(tp, ours)).toMatchObject({ status: "open" });
      expect((await strict.get(tp, ours))?.outcome).toBeUndefined();
    });

    it("items made on the call's UTC day neither count nor change", async () => {
      const ids = await many(4);
      const [tp, today] = await ask("today", "own-today", at(3, 0));
      expect(await store().setOutcomeForBucket(BUCKET, "added", NEXT_DAY)).toBe("too_few");
      ids.push(await ask("p4", "own-4"));
      expect(await store().setOutcomeForBucket(BUCKET, "added", NEXT_DAY)).toBe("applied");
      expect((await store().get(tp, today))?.outcome).toBeUndefined();
      expect((await store().get(tp, today))?.status).toBe("open");
    });

    it("touches only its own bucket: another topic stays as it was", async () => {
      await many(5);
      const [op, other] = await ask("why", "own-why", T0, store(), "why");
      expect(await store().setOutcomeForBucket(BUCKET, "added", NEXT_DAY)).toBe("applied");
      expect(await store().get(op, other)).toMatchObject({ status: "open" });
      expect((await store().get(op, other))?.outcome).toBeUndefined();
    });

    it("topicBuckets: four owners give nothing, even asked for one; a fifth gives the bucket and its owner count, ordered by topic", async () => {
      await many(4);
      expect(await store().topicBuckets(WINDOW)).toEqual([]);
      expect(await store().topicBuckets(WINDOW, 1)).toEqual([]);
      await ask("p4", "own-4");
      for (let i = 0; i < 5; i++) await ask(`why${i}`, `own-${i}`, T0, store(), "why");
      expect(await store().topicBuckets(WINDOW)).toEqual([
        { ...BUCKET, owners: 5 },
        { topicId: "why", gapType: "not_known_yet", owners: 5 },
      ]);
    });

    it("topicBuckets counts owners, not projects, and never a project with no owner or an internal owner", async () => {
      const strict = t!.withInternal((o) => o.startsWith("team-"));
      await many(5, (i) => `own-${Math.min(i, 3)}`, strict);
      await ask("dev", null, T0, strict);
      await ask("team", "team-a", T0, strict);
      expect(await strict.topicBuckets(WINDOW)).toEqual([]);
      await ask("p5", "own-5", T0, strict);
      expect(await strict.topicBuckets(WINDOW)).toEqual([{ ...BUCKET, owners: 5 }]);
    });

    it("topicBuckets reads only open requests made in the window, before the call's UTC day", async () => {
      await many(4);
      await ask("today", "own-today", at(3, 0));
      await ask("early", "own-early", new Date(WINDOW.since.getTime() - 1));
      await store().open({ projectId: t!.project("quote"), runKind: "report", runId: "q1", now: T0, ...quote });
      expect(await store().topicBuckets(WINDOW)).toEqual([]);
      await ask("p4", "own-4");
      expect(await store().topicBuckets(WINDOW)).toEqual([{ ...BUCKET, owners: 5 }]);
      expect(await store().setOutcomeForBucket(BUCKET, "not_planned", NEXT_DAY)).toBe("applied");
      expect(await store().topicBuckets(WINDOW)).toEqual([]);
    });

    it("topicBuckets refuses a bad window before reading", async () => {
      await expect(store().topicBuckets({ since: new Date("x"), now: NEXT_DAY })).rejects.toThrow();
      await expect(store().topicBuckets({ ...WINDOW, extra: 1 } as never)).rejects.toThrow();
      await expect(store().topicBuckets(WINDOW, -1)).rejects.toThrow();
    });

    it("a repeated outcome keeps its first time, and reopen clears the outcome", async () => {
      const ids = await many(5);
      expect(await store().setOutcomeForBucket(BUCKET, "seen", NEXT_DAY)).toBe("applied");
      expect(await store().setOutcomeForBucket(BUCKET, "seen", new Date(NEXT_DAY.getTime() + 2 * DAY))).toBe("applied");
      const [p, id] = ids[0]!;
      expect((await store().get(p, id))?.outcomeAt).toEqual(NEXT_DAY);
      expect(await store().decide(p, id, "declined", "founder", NEXT_DAY)).toBe(true);
      await store().reopen(p, id);
      const back = await store().get(p, id);
      expect(back).toMatchObject({ status: "open" });
      for (const k of ["outcome", "outcomeAt", "decidedAt", "decidedBy"] as const) expect(back?.[k]).toBeUndefined();
    });
  });
}
