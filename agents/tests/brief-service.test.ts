import { describe, expect, it } from "vitest";
import { createBriefService, memoryBriefStore } from "../src/brief/service";
import { emptyBrief } from "../src/brief/schema";

const draft = (projectId = "p1") => emptyBrief({ projectId, sourceUrl: "https://example.com/", createdBy: "site" });

describe("briefService", () => {
  it("starts at version 1 and increments per project", async () => {
    const s = createBriefService(memoryBriefStore());
    expect((await s.appendVersion(draft())).version).toBe(1);
    expect((await s.appendVersion(draft())).version).toBe(2);
    expect((await s.appendVersion(draft("p2"))).version).toBe(1);
  });
  it("latest returns the newest version, or null", async () => {
    const s = createBriefService(memoryBriefStore());
    expect(await s.latest("p1")).toBeNull();
    await s.appendVersion(draft());
    await s.appendVersion(draft());
    expect((await s.latest("p1"))?.version).toBe(2);
  });
  it("rejects an invalid Brief before storing it", async () => {
    const s = createBriefService(memoryBriefStore());
    const bad = draft();
    bad.product = { status: "observed", value: "x" } as never;
    await expect(s.appendVersion(bad)).rejects.toThrow();
    expect(await s.latest("p1")).toBeNull();
  });
  it("keeps old versions unchanged", async () => {
    const store = memoryBriefStore();
    const s = createBriefService(store);
    const v1 = await s.appendVersion(draft());
    await s.appendVersion(draft());
    expect((await s.get("p1", 1))).toEqual(v1);
  });
});
