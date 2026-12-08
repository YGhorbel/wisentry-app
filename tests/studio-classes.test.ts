import { describe, expect, it } from "vitest";
import { WIDGET_IDS } from "@/lib/dashboard/widget-registry";
import {
  allowedSet, allowsWidget, ClassChangeAccepted, ClassViewSchema, groupsFor, starterPromptsFor, type ClassView,
} from "@/lib/studio/classes";
import { closest } from "@/lib/studio/intents";
import { ASK_GROUPS, STARTER_PROMPTS } from "@/lib/studio/sample";

const HIDDEN = ["persona-cards", "citation-reddit"];
const b2b: ClassView = {
  class: "b2b", packRef: "b2b@1", audienceNoun: "buyers", briefRerun: false,
  widgets: WIDGET_IDS.filter((id) => !HIDDEN.includes(id)), chips: ["visibility", "share", "sentiment"],
};
const b2c: ClassView = { ...b2b, class: "b2c", packRef: "b2c@1", audienceNoun: "customers", widgets: [...WIDGET_IDS] };

describe("ClassViewSchema", () => {
  it("accepts the agents view and a null class", () => {
    expect(ClassViewSchema.parse(b2b)).toEqual(b2b);
    expect(ClassViewSchema.safeParse({ ...b2c, class: null, packRef: null }).success).toBe(true);
  });
  it("rejects stray fields, unknown ids and bad refs", () => {
    for (const bad of [
      { ...b2b, extra: 1 }, { ...b2b, widgets: ["nope"] }, { ...b2b, chips: ["persona-cards"] }, { ...b2b, packRef: "b2b@0" },
      { ...b2b, class: "b2x" }, { ...b2b, audienceNoun: "users" }, { ...b2b, briefRerun: "yes" },
    ]) expect(ClassViewSchema.safeParse(bad).success).toBe(false);
  });
  it("checks the change reply's item id", () => {
    expect(ClassChangeAccepted.safeParse({ itemId: "inb_" + "a".repeat(20) }).success).toBe(true);
    expect(ClassChangeAccepted.safeParse({ itemId: "x" }).success).toBe(false);
  });
});

describe("class filters", () => {
  it("no view filters nothing", () => {
    expect(allowsWidget(null, "persona-cards")).toBe(true);
    expect(allowedSet(null)).toBeUndefined();
    expect(starterPromptsFor(null)).toEqual([...STARTER_PROMPTS]);
    expect(groupsFor(null)).toEqual(ASK_GROUPS.map((g) => ({ ...g })));
  });
  it("b2b drops the customers group and keeps the starters its chips allow", () => {
    expect(allowsWidget(b2b, "persona-cards")).toBe(false);
    expect(allowsWidget(b2b, "share")).toBe(true);
    expect(groupsFor(b2b).map((g) => g.intentId)).not.toContain("customers");
    expect(groupsFor(b2b)).toHaveLength(ASK_GROUPS.length - 1);
    expect(starterPromptsFor(b2b)).toEqual([...STARTER_PROMPTS]);
  });
  it("a chip the pack drops leaves the starters", () => {
    expect(starterPromptsFor({ ...b2b, chips: ["visibility", "share"] })).not.toContain("How do AI answers talk about me?");
  });
  it("the customers group speaks the class's audience noun when the pack shows it", () => {
    const g = groupsFor({ ...b2c, audienceNoun: "buyers" }).find((x) => x.intentId === "customers")!;
    expect(g).toMatchObject({ label: "Who are my buyers?", question: "Who are my buyers?" });
    expect(groupsFor(b2c).find((x) => x.intentId === "customers")!.label).toBe("Who are my customers?");
  });
  it("closest never suggests a widget outside the allowed set", () => {
    for (const q of ["who buys from reddit", "persona", "anything"]) {
      const out = closest(q, 3, allowedSet(b2b));
      expect(out).toHaveLength(3);
      for (const id of out) expect(HIDDEN).not.toContain(id);
    }
    expect(closest("persona", 3)[0]).toBe("persona-cards");
  });
});
