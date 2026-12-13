import { describe, expect, it } from "vitest";
import { INTENTS, matchIntent } from "@/lib/studio/intents";
import { NOT_YET, partialAnswer } from "@/lib/studio/partial";

const share = INTENTS.find((i) => i.id === "share")!;
const ids = (text: string) => partialAnswer(text, matchIntent(text)).missing.map((m) => m.id);

describe("partialAnswer (#177 Q17)", () => {
  it("answers the matched intent and names the why part it cannot answer yet", () => {
    const text = "Why does AI recommend Competitor X over us?";
    const out = partialAnswer(text, matchIntent(text));
    expect(out.answered?.id).toBe("share");
    expect(out.missing).toEqual([NOT_YET.find((t) => t.id === "why")]);
    expect(out.missing[0]!.note).toBe("Waits for the AI claims check.");
  });

  it("names revenue and traffic as not connected", () => {
    const out = partialAnswer("Compare us on share of voice, revenue and traffic", share);
    expect(out.missing.map((m) => m.id)).toEqual(["revenue", "traffic"]);
    for (const m of out.missing) expect(m.note).toBe("Not connected yet.");
  });

  it("lists each part once, in table order, whatever the order in the question", () => {
    expect(partialAnswer("traffic and revenue and traffic, why?", share).missing.map((m) => m.id)).toEqual(["why", "revenue", "traffic"]);
  });

  it("is case-insensitive and matches only where a word starts", () => {
    expect(partialAnswer("WHY is my SOV down?", share).missing.map((m) => m.id)).toEqual(["why"]);
    expect(partialAnswer("my sov and my prerevenue plan", share).missing).toEqual([]);
  });

  it("reports nothing missing for a question it can fully answer", () => {
    expect(ids("Chart my share of voice")).toEqual([]);
    expect(partialAnswer("Chart my share of voice", share)).toEqual({ answered: share, missing: [] });
  });

  it("is not a partial answer when nothing was answered", () => {
    expect(partialAnswer("Why is my revenue down?", null)).toEqual({ answered: null, missing: [] });
    expect(partialAnswer("", null)).toEqual({ answered: null, missing: [] });
  });

  it("has a fixed table with names and notes, and no invented numbers", () => {
    expect(NOT_YET.map((t) => t.id)).toEqual(["why", "revenue", "traffic"]);
    for (const t of NOT_YET) {
      expect(t.name.length).toBeGreaterThan(0);
      expect(t.keywords.length).toBeGreaterThan(0);
      expect(`${t.name} ${t.note}`).not.toMatch(/\d|\$/);
    }
  });
});
