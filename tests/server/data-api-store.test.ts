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
