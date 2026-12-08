import { describe, expect, it, vi } from "vitest";
import { buildRegistry } from "../src/registry";
import { createRunClassResolver } from "../src/registry/classes/run-class";
import type { BusinessClass } from "../src/registry/classes/schema";
import { runListener } from "../src/listener/run";
import { replayAdapter } from "../src/listener/sources/replay";
import type { SourceAdapter } from "../src/listener/sources/types";
import { NARROW_PACKS, classReader } from "./helpers/class-packs";
import { FETCHED_AT, FIXTURES, makeDeps, rid } from "./helpers/listener-fakes";

/** C3 of ADR #179: the Listener reads only the sources its project's class pack allows. Fakes only: the "forum" adapter replays files. */
const registry = buildRegistry({ readFile: () => { throw new Error("no file"); } });
const as = (id: string): SourceAdapter => ({ ...replayAdapter({ dir: FIXTURES, fetchedAt: FETCHED_AT }), id });

function setup(cls: BusinessClass | null) {
  const projectId = `test-listener-class-${rid()}`;
  const forum = as("linkup:forum"), news = as("linkup:news");
  const forumSearch = vi.spyOn(forum, "search"), newsSearch = vi.spyOn(news, "search");
  const classes = createRunClassResolver({ projects: classReader({ [projectId]: cls }), entries: registry, packs: NARROW_PACKS });
  const d = makeDeps({ adapters: [forum, news], classes });
  return { projectId, d, forumSearch, newsSearch };
}
const finished = async (s: ReturnType<typeof setup>) => {
  const r = await runListener(s.d.deps, s.projectId);
  if (r.kind !== "finished") throw new Error("expected a finished run");
  return r.run;
};

describe("Listener class filter", () => {
  it("a b2b project never searches a source its pack excludes", async () => {
    const s = setup("b2b");
    const r = await finished(s);
    expect(s.forumSearch).not.toHaveBeenCalled();
    expect(s.newsSearch).toHaveBeenCalled();
    expect(r.counts.not_in_pack).toBe(1);
    expect(r.counts["not_in_pack@linkup:forum"]).toBe(1);
  });

  it("a null class reads what a b2c project reads", async () => {
    const n = setup(null), c = setup("b2c");
    const rn = await finished(n), rc = await finished(c);
    expect(n.forumSearch).toHaveBeenCalled();
    expect(rn.counts.not_in_pack).toBeUndefined();
    expect(n.forumSearch.mock.calls.length).toBe(c.forumSearch.mock.calls.length);
    expect(rn.counts.newPosts).toBe(rc.counts.newPosts);
  });

  it("a run whose every source is outside the pack stops before any search", async () => {
    const projectId = `test-listener-class-${rid()}`;
    const forum = as("linkup:forum"); const spy = vi.spyOn(forum, "search");
    const classes = createRunClassResolver({ projects: classReader({ [projectId]: "b2b" }), entries: registry, packs: NARROW_PACKS });
    const r = await runListener(makeDeps({ adapters: [forum], classes }).deps, projectId);
    if (r.kind !== "finished") throw new Error("expected a finished run");
    expect(spy).not.toHaveBeenCalled();
    expect(r.run).toMatchObject({ status: "cancelled", stopReason: "not_in_pack" });
  });

  it("C5: each run reads the class as it is at start, with no stored pack ref, so a class change applies from the next run", async () => {
    const projectId = `test-listener-class-${rid()}`;
    const forum = as("linkup:forum"); const spy = vi.spyOn(forum, "search");
    const map: Record<string, BusinessClass | null> = { [projectId]: "b2c" };
    const inner = createRunClassResolver({ projects: classReader(map), entries: registry, packs: NARROW_PACKS });
    const calls: unknown[][] = [];
    const classes: typeof inner = (...a) => { calls.push(a); return inner(...a); };
    const first = await runListener(makeDeps({ adapters: [forum], classes }).deps, projectId);
    expect(first.kind).toBe("finished");
    const searched = spy.mock.calls.length;
    expect(searched).toBeGreaterThan(0);
    map[projectId] = "b2b"; // the change is approved between two runs
    const second = await runListener(makeDeps({ adapters: [forum], classes }).deps, projectId);
    if (second.kind !== "finished") throw new Error("expected a finished run");
    expect(spy.mock.calls.length).toBe(searched); // b2b leaves the forum out: no new search
    expect(second.run).toMatchObject({ stopReason: "not_in_pack" });
    expect(calls).toEqual([[projectId, "internal_test"], [projectId, "internal_test"]]); // one read per run, never a pack ref to resume under
  });

  it("a class read that fails rejects the run before it is claimed (fail closed)", async () => {
    const classes = async () => { throw new Error("db down"); };
    const d = makeDeps({ classes });
    await expect(runListener(d.deps, `test-listener-class-${rid()}`)).rejects.toThrow("db down");
  });
});
