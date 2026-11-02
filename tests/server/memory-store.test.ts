// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createMemoryStore } from "@/server/db/memory-store";
import type { SignupRow } from "@/server/waitlist/submission";

const row: SignupRow = {
  email: "founder@example.com", mode: "business", url: "https://shop.example.com", idea: null,
  audience: null, country: "France", model: null, stage: "Building it",
};

describe("memory store", () => {
  it("inserts a new signup, then updates it on the same email", async () => {
    const s = createMemoryStore();
    const first = await s.upsertSignup(row);
    expect(first.inserted).toBe(true);
    expect(first.welcomeSentAt).toBeNull();
    const second = await s.upsertSignup({ ...row, stage: "Earning revenue" });
    expect(second).toMatchObject({ id: first.id, inserted: false });
    expect(s.dump()[0].stage).toBe("Earning revenue");
    expect(s.dump()).toHaveLength(1);
  });

  it("lets only one caller claim the welcome, and a release reopens it", async () => {
    const s = createMemoryStore();
    const { id } = await s.upsertSignup(row);
    expect(await s.claimWelcome(id)).toBe(true);
    expect(await s.claimWelcome(id)).toBe(false);
    await s.releaseWelcome(id);
    expect(await s.claimWelcome(id)).toBe(true);
  });

  it("remembers that the welcome was sent", async () => {
    const s = createMemoryStore();
    const { id } = await s.upsertSignup(row);
    await s.claimWelcome(id);
    await s.markTeamNotified(id);
    expect((await s.upsertSignup(row)).welcomeSentAt).toBeInstanceOf(Date);
    expect(s.dump()[0].teamNotifiedAt).toBeInstanceOf(Date);
  });

  it("counts only attempts after the given time, per ip hash", async () => {
    const s = createMemoryStore();
    const now = new Date();
    await s.recordAttempt("a", now);
    await s.recordAttempt("a", now);
    await s.recordAttempt("b", now);
    expect(await s.countRecentAttempts("a", new Date(Date.now() - 60_000))).toBe(2);
    expect(await s.countRecentAttempts("a", new Date(Date.now() + 60_000))).toBe(0);
  });
});
