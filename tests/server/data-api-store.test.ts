// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import type { RDSDataClient } from "@aws-sdk/client-rds-data";
import { createDataApiStore } from "@/server/db/store";

const db = { resourceArn: "arn:cluster", secretArn: "arn:secret", database: "wisentry" };

function fakeClient(records: unknown[][] = []) {
  const send = vi.fn<(...a: unknown[]) => Promise<object>>(async () => ({ records, columnMetadata: [{ name: "id" }, { name: "inserted" }, { name: "welcome_sent_at" }] }));
  return { client: { send } as unknown as RDSDataClient, send };
}

describe("data api store", () => {
  it("upserts on email and reports whether the row is new", async () => {
    const { client, send } = fakeClient([[{ stringValue: "u1" }, { booleanValue: true }, { isNull: true }]]);
    const store = createDataApiStore(db, "us-east-1", client);
    const r = await store.upsertSignup({
      email: "a@b.co", mode: "idea", url: null, idea: "An idea long enough", audience: "Parents",
      country: "France", model: "Freemium", stage: null,
    });
    const input = (send.mock.calls[0][0] as { input: { sql: string; resourceArn: string; database: string } }).input;
    expect(input.sql).toMatch(/insert into "waitlist_signups"/i);
    expect(input.sql).toMatch(/on conflict \("email"\) do update/i);
    expect(input.sql).toMatch(/xmax = 0/);
    expect([input.resourceArn, input.database]).toEqual(["arn:cluster", "wisentry"]);
    expect(r).toEqual({ id: "u1", inserted: true, welcomeSentAt: null });
  });
});

describe("data api store warm-up", () => {
  it("sends a trivial query that wakes the database", async () => {
    const { client, send } = fakeClient([[{ longValue: 1 }]]);
    await createDataApiStore(db, "us-east-1", client).warmUp();
    expect((send.mock.calls[0][0] as { input: { sql: string } }).input.sql).toMatch(/select 1/i);
  });
});

describe("data api store welcome claim", () => {
  it("claims atomically only while welcome_sent_at is null", async () => {
    const { client, send } = fakeClient([[{ stringValue: "u1" }]]);
    const store = createDataApiStore(db, "us-east-1", client);
    expect(await store.claimWelcome("u1")).toBe(true);
    const sql = (send.mock.calls[0][0] as { input: { sql: string } }).input.sql;
    expect(sql).toMatch(/update "waitlist_signups" set "welcome_sent_at"/i);
    expect(sql).toMatch(/"welcome_sent_at" is null/i);
    expect(sql).toMatch(/returning/i);
  });

  it("reports false when another submit already claimed it", async () => {
    const { client } = fakeClient([]);
    expect(await createDataApiStore(db, "us-east-1", client).claimWelcome("u1")).toBe(false);
  });
});

describe("data api store while Aurora resumes from pause", () => {
  const resuming = Object.assign(new Error("resuming"), { name: "DatabaseResumingException" });
  const row = {
    email: "a@b.co", mode: "business" as const, url: "https://x.example.com", idea: null, audience: null,
    country: "France", model: null, stage: "Building it",
  };

  it("retries until the database is awake", async () => {
    const send = vi
      .fn<(...a: unknown[]) => Promise<object>>()
      .mockRejectedValueOnce(resuming)
      .mockRejectedValueOnce(resuming)
      .mockResolvedValue({ records: [[{ stringValue: "u1" }, { booleanValue: false }, { isNull: true }]] });
    const store = createDataApiStore(db, "us-east-1", { send } as unknown as RDSDataClient, { sleep: async () => {} });
    expect(await store.upsertSignup(row)).toMatchObject({ id: "u1", inserted: false });
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("gives up after the retry budget and rethrows", async () => {
    const send = vi.fn<(...a: unknown[]) => Promise<object>>().mockRejectedValue(resuming);
    const store = createDataApiStore(db, "us-east-1", { send } as unknown as RDSDataClient, { sleep: async () => {} });
    await expect(store.upsertSignup(row)).rejects.toMatchObject({ cause: { name: "DatabaseResumingException" } });
    expect(send.mock.calls.length).toBeLessThanOrEqual(10);
  });

  it("does not retry other errors", async () => {
    const send = vi.fn<(...a: unknown[]) => Promise<object>>().mockRejectedValue(new Error("boom"));
    const store = createDataApiStore(db, "us-east-1", { send } as unknown as RDSDataClient, { sleep: async () => {} });
    await expect(store.upsertSignup(row)).rejects.toMatchObject({ cause: { message: "boom" } });
    expect(send).toHaveBeenCalledTimes(1);
  });
});
