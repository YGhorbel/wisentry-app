import { describe, expect, it } from "vitest";
import { WIDGET_IDS } from "@/lib/dashboard/widget-registry";
import { AUDIENCE_COPY, AUDIENCE_NOUNS, BUSINESS_CLASSES, CLASS_LABELS } from "@/lib/studio/classes";
import { STUDIO_SHOWABLE } from "@/lib/studio/showable";
import { BUSINESS_CLASSES as AGENT_CLASSES, CLASS_PACKS } from "../agents/src/registry/classes";
import { ClassPackSchema } from "../agents/src/registry/classes/schema";

// C5 of ADR #179: the agents packs own which widgets, chips and audience noun a class has; Next owns the copy. This fails on drift.
describe("class pack mirror", () => {
  it("knows the same classes and audience nouns", () => {
    expect([...BUSINESS_CLASSES]).toEqual([...AGENT_CLASSES]);
    expect([...AUDIENCE_NOUNS]).toEqual([...ClassPackSchema.shape.labels.shape.audienceNoun.options]);
  });
  for (const cls of AGENT_CLASSES) {
    it(`${cls}: copy exists and every widget and chip is known`, () => {
      const p = CLASS_PACKS[cls];
      expect(CLASS_LABELS[cls]).toBeTruthy();
      expect(AUDIENCE_COPY[p.labels.audienceNoun]).toBeTruthy();
      for (const id of p.widgets.show) expect(WIDGET_IDS as string[]).toContain(id);
      for (const id of p.widgets.chips) expect(STUDIO_SHOWABLE as readonly string[]).toContain(id);
    });
  }
});
