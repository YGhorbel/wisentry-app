import { describe, expect, it } from "vitest";
import fixture from "../agents/fixtures/monitor/vis-cells.json";
import { trailingMetric, type Cell } from "@/lib/dashboard/source/compute";

/** The monitor (agents package) copies the dashboard's 7-day visibility formula. Both read this one fixture, whose numbers were computed apart from either. */
describe("monitor visibility maths matches the dashboard's", () => {
  for (const c of fixture.checks) {
    it(`${c.entityId} on ${c.day}`, () => {
      expect(trailingMetric(fixture.cells as Cell[], c.entityId, c.day, "visibility")).toBe(c.visibility);
    });
  }
});
