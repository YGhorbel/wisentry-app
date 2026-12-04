import { describe, expect, it } from "vitest";
import { WIDGET_GROUPS, WIDGET_REGISTRY, isWidgetId } from "@/lib/dashboard/widget-registry";
import { INTENTS, closest, matchIntent } from "@/lib/studio/intents";
import { AskSelectionSchema } from "@/lib/studio/ask";
import { STUDIO_SHOWABLE } from "@/lib/studio/showable";
import { STUDIO_ASKS, V0_SCORE } from "./fixtures/studio-asks";

const widgetOf = (text: string) => matchIntent(text)?.widgetId ?? null;

describe("intent map (H26, AF1)", () => {
  it("every intent's widget passes isWidgetId, and ids and keywords are clean", () => {
    expect(new Set(INTENTS.map((i) => i.id)).size).toBe(INTENTS.length);
    for (const i of INTENTS) {
      expect(isWidgetId(i.widgetId), i.id).toBe(true);
      expect(i.keywords.length, i.id).toBeGreaterThan(0);
      for (const k of i.keywords) expect(k, i.id).toBe(k.toLowerCase().trim());
    }
  });

  it("has exactly one lead intent per group", () => {
    for (const g of WIDGET_GROUPS) {
      const leads = INTENTS.filter((i) => i.lead && WIDGET_REGISTRY[i.widgetId].group === g.id);
      expect(leads.map((i) => i.id), g.id).toHaveLength(1);
    }
  });

  it('sends "who buys" and "customers" to persona-cards', () => {
    expect(widgetOf("who buys")).toBe("persona-cards");
    expect(widgetOf("Who BUYS from us?")).toBe("persona-cards");
    expect(widgetOf("customers")).toBe("persona-cards");
    expect(widgetOf("Tell me about my customers")).toBe("persona-cards");
  });

  it("follows the #159 keyword table", () => {
    const table: Array<[string, string]> = [
      ["share of voice", "share"], ["my sov", "share"], ["us vs competitors", "share"], ["compare us", "share"],
      ["am i showing up", "visibility"], ["am i visible", "visibility"], ["visibility", "visibility"], ["was i mentioned", "visibility"],
      ["sentiment", "sentiment"], ["how do they talk about me", "sentiment"], ["what tone", "sentiment"], ["positive", "sentiment"], ["negative", "sentiment"],
      ["who do they cite", "citations"], ["citation", "citations"], ["sources", "citations"],
      ["reddit", "citation-reddit"], ["what do they search for", "fanout"], ["queries", "fanout"], ["fan-out", "fanout"],
      ["google", "seo"], ["seo", "seo"], ["rank", "seo"], ["keywords", "seo"],
      ["what changed", "cross"], ["this week", "cross"], ["anything new", "cross"], ["a competitor moved", "competitor-changes"],
      ["persona", "persona-cards"],
    ];
    for (const [text, widget] of table) expect(widgetOf(text), text).toBe(widget);
  });

  it('sends "over us" and "instead of" questions to share (#177 P5)', () => {
    expect(widgetOf("Why does AI recommend Competitor X over us?")).toBe("share");
    expect(widgetOf("Who does AI recommend instead of us?")).toBe("share");
  });

  it('keeps "recommend us" out of share, so the [SAMPLE] ask set keeps its v0 results (#177 P5 collision)', () => {
    // "recommend" alone would turn this visibility ask into share; the brief says keep the existing result.
    expect(matchIntent("How often does Perplexity recommend us?")).toBeNull();
  });

  it("is case-insensitive and ignores punctuation and extra spaces", () => {
    expect(widgetOf("  SHARE   of VOICE?! ")).toBe("share");
    expect(widgetOf("Share-of-voice")).toBe("share");
    expect(widgetOf("fan out")).toBe("fanout");
  });

  it("the first rule wins, whatever the order of words in the question", () => {
    const first = INTENTS[0]!;
    const last = INTENTS[INTENTS.length - 1]!;
    expect(matchIntent(`${last.keywords[0]} and ${first.keywords[0]}`)?.id).toBe(first.id);
  });

  it("returns null for no match, an empty question or a keyword inside another word", () => {
    expect(matchIntent("")).toBeNull();
    expect(matchIntent("   ")).toBeNull();
    expect(matchIntent("write me a poem")).toBeNull();
    expect(matchIntent("I am so excited")).toBeNull(); // "cite" only matches at the start of a word
  });
});

describe("closest (H26, #159 section 5)", () => {
  it("returns 3 distinct known widgets", () => {
    for (const text of ["", "pricing", "reddit", "seo pages", "who buys"]) {
      const out = closest(text, 3);
      expect(out, text).toHaveLength(3);
      expect(new Set(out).size, text).toBe(3);
      for (const id of out) expect(isWidgetId(id), id).toBe(true);
    }
  });

  it("ranks keyword overlap first", () => {
    expect(closest("seo pages", 3)[0]).toBe("pages");
  });

  it("then fills from the same group", () => {
    expect(closest("reddit", 3)).toEqual(["citation-reddit", "citations", "citation-categories"]);
  });

  it("then falls back to the showable widgets", () => {
    expect(closest("who buys", 3)).toEqual(["persona-cards", "share", "visibility"]);
    expect(closest("write me a poem", 3)).toEqual(STUDIO_SHOWABLE.slice(0, 3));
  });

  it("never returns more than asked", () => {
    expect(closest("seo", 2)).toHaveLength(2);
    expect(closest("seo", 0)).toEqual([]);
  });
});

describe("AskSelectionSchema (D8.2)", () => {
  it("accepts a showable widget with an optional 7, 30 or 90 day range", () => {
    expect(AskSelectionSchema.safeParse({ widgetId: "share" }).success).toBe(true);
    for (const range of [7, 30, 90]) expect(AskSelectionSchema.safeParse({ widgetId: "sentiment", range }).success).toBe(true);
  });

  it("refuses a widget that is not showable, an unknown id, another range and any extra key", () => {
    expect(AskSelectionSchema.safeParse({ widgetId: "persona-cards" }).success).toBe(false);
    expect(AskSelectionSchema.safeParse({ widgetId: "nope" }).success).toBe(false);
    expect(AskSelectionSchema.safeParse({ widgetId: "share", range: 14 }).success).toBe(false);
    expect(AskSelectionSchema.safeParse({ widgetId: "share", projectId: "p1" }).success).toBe(false);
    expect(AskSelectionSchema.safeParse({ widgetId: "share", data: {} }).success).toBe(false);
  });
});

describe("[SAMPLE] ask set (H26)", () => {
  it("has exactly 50 asks, each expecting a known widget or none", () => {
    expect(STUDIO_ASKS).toHaveLength(50);
    for (const a of STUDIO_ASKS) expect(a.expected === "none" || isWidgetId(a.expected), a.text).toBe(true);
    expect(new Set(STUDIO_ASKS.map((a) => a.text)).size).toBe(50);
  });

  it("covers all 7 groups", () => {
    const groups = new Set(STUDIO_ASKS.flatMap((a) => (a.expected === "none" ? [] : [WIDGET_REGISTRY[a.expected].group])));
    expect([...groups].sort()).toEqual(WIDGET_GROUPS.map((g) => g.id).sort());
  });

  it("records the v0 score (no bar; v1 must reach 45 of 50 in H31)", () => {
    const score = STUDIO_ASKS.filter((a) => (widgetOf(a.text) ?? "none") === a.expected).length;
    expect(score).toBe(V0_SCORE);
  });
});
