import { describe, expect, it } from "vitest";
import { memoryBriefStore } from "../src/brief/service";
import { runListener } from "../src/listener/run";
import { classView } from "../src/projects/class-change";
import { memoryProjectStore } from "../src/projects/store";
import { buildRegistry } from "../src/registry";
import { CLASS_PACKS, type BusinessClass } from "../src/registry/classes";
import { createRunClassResolver } from "../src/registry/classes/run-class";
import { makeDeps, rid } from "./helpers/listener-fakes";

/**
 * C6 of ADR #179: a smoke test of each shipped class pack, end to end on the synthetic Listener replay (`fixtures/listener/`). The real
 * packs and the real registry, a memory project store, the fake classifier and embedder: no model, no network, no database. The
 * expected values are written out here, not read from the packs, so a pack change has to change this file too.
 */
const registry = buildRegistry({ readFile: () => { throw new Error("no file"); } });

const ALL_WIDGETS = [
  "kpis", "cross", "emerging", "competitor-changes", "won-lost", "persona-cards", "landscape", "visibility", "share", "prompt-visibility",
  "sov-leaderboard", "sentiment", "sentiment-by-model", "responses", "sentiment-quotes", "citations", "citation-categories",
  "citation-page-types", "citation-urls", "citation-changes", "content-gaps", "opportunities", "citation-reddit", "fanout",
  "fanout-prompts", "top-queries", "query-words", "seo", "seo-devices", "seo-countries", "keywords", "pages", "technical", "backlinks",
];
const CONSUMER_ONLY = ["persona-cards", "citation-reddit"];
const V1_PLAN = {
  objectives: ["audience discovery", "demand", "competitors", "countries"],
  defaultObjective: "audience discovery",
  workflows: [
    "onboardingTurn", "briefFromSite", "listenerRun", "insightSegments", "insightObjections", "insightExplore",
    "reportRun", // since the report became a workflow (report/workflow.ts, H18)
    "visibilityRun", "seoCrawlRun", "gscPullRun", "bingPullRun", "pageWatchRun", "monitorRun",
  ],
};

const EXPECTED: Record<BusinessClass, { packRef: string; audienceNoun: string; widgets: string[]; chips: string[] }> = {
  b2c: { packRef: "b2c@1", audienceNoun: "customers", widgets: ALL_WIDGETS, chips: ["visibility", "share", "sentiment"] },
  b2b: { packRef: "b2b@1", audienceNoun: "buyers", widgets: ALL_WIDGETS.filter((w) => !CONSUMER_ONLY.includes(w)), chips: ["visibility", "share", "sentiment"] },
  b2b2c: { packRef: "b2b2c@1", audienceNoun: "partners_and_users", widgets: ALL_WIDGETS.filter((w) => !CONSUMER_ONLY.includes(w)), chips: ["visibility", "share", "sentiment"] },
};

/** A project owned by a fake founder, its class set as the Guide's confirm_class would set it (or left unset). */
async function replay(cls: BusinessClass | null) {
  const projectId = `test-class-smoke-${rid()}`;
  const projects = memoryProjectStore(), briefs = memoryBriefStore();
  await projects.claim(projectId, "founder-a");
  if (cls) await projects.setClass(projectId, cls, new Date("2026-11-01T00:00:00Z"));
  const classes = createRunClassResolver({ projects, entries: registry, clock: () => new Date("2026-11-02T00:00:00Z") });
  const rc = await classes(projectId, "internal_test");
  const r = await runListener(makeDeps({ classes }).deps, projectId);
  if (r.kind !== "finished") throw new Error("expected a finished run");
  return { run: r.run, rc, view: await classView({ projects, briefs }, projectId), events: await projects.classEvents(projectId) };
}

describe("class pack replay smoke (C6)", () => {
  const baseline = replay("b2c");

  for (const cls of ["b2c", "b2b", "b2b2c"] as const) {
    it(`${cls}: the replay runs under ${EXPECTED[cls].packRef} and yields the pack's plan, widgets and chips`, async () => {
      const { run, rc, view } = await replay(cls);
      const want = EXPECTED[cls];

      // The run: every v1 pack allows the replay source, so it finishes with the same posts as b2c and nothing left out.
      expect(run.status).toBe("done");
      expect(run.counts.not_in_pack).toBeUndefined();
      expect(run.counts.newPosts).toBeGreaterThan(0);
      expect(run.counts.newPosts).toBe((await baseline).run.counts.newPosts);

      // The class the run resolved, and the widget entries it may use.
      expect(rc.cls).toBe(cls);
      expect(rc.packRef).toBe(want.packRef);
      expect(rc.allowed.has("replay")).toBe(true);
      expect([...rc.allowed].filter((id) => id.startsWith("widget:")).sort()).toEqual(want.widgets.map((w) => `widget:${w}`).sort());

      // The plan of the pack the run used.
      const p = CLASS_PACKS[rc.cls].plan;
      expect({ objectives: [...p.objectives], defaultObjective: p.defaultObjective, workflows: [...p.workflows] }).toEqual(V1_PLAN);

      // What Studio gets from GET /projects/class.
      expect(view).toEqual({ class: cls, packRef: want.packRef, audienceNoun: want.audienceNoun, widgets: want.widgets, chips: want.chips, briefRerun: false });
    });
  }

  it("a classless project is backfilled silently to b2c v1 and replays exactly as b2c", async () => {
    const { run, rc, view, events } = await replay(null);
    expect(rc).toMatchObject({ cls: "b2c", packRef: "b2c@1" });
    expect(events.map((e) => [e.from, e.to, e.source, e.packVersion])).toEqual([[null, "b2c", "backfill", 1]]);
    expect(run.counts.newPosts).toBe((await baseline).run.counts.newPosts);
    expect(view).toMatchObject({ class: "b2c", packRef: "b2c@1", widgets: EXPECTED.b2c.widgets, chips: EXPECTED.b2c.chips });
  });
});
