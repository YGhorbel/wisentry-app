import { describe, expect, it } from "vitest";
import { ROUTE_IDS, matchKeywords } from "../src/ask-router/keywords";
import { ROUTER_KEYWORDS } from "../src/ask-router/keywords-data";
import { SHOWABLE_WIDGET_IDS } from "../src/registry/widgets-data";

describe("ask router stage 1: keywords", () => {
  it("covers every showable widget and only those, plus none", () => {
    expect([...ROUTE_IDS].sort()).toEqual([...SHOWABLE_WIDGET_IDS, "none"].sort());
    expect(ROUTER_KEYWORDS.map((r) => r.widgetId).sort()).toEqual([...SHOWABLE_WIDGET_IDS].sort());
  });
  it("matches each showable widget", () => {
    expect(matchKeywords("What did a competitor change on their site?")).toBe("competitor-changes");
    expect(matchKeywords("What is my share of voice?")).toBe("share");
    expect(matchKeywords("Am I showing up in AI answers?")).toBe("visibility");
    expect(matchKeywords("How is the sentiment about us?")).toBe("sentiment");
  });
  it("first rule wins, in the Next order (competitor changes before share)", () => {
    expect(matchKeywords("compare the competitor page edits")).toBe("competitor-changes");
  });
  it("anchors a keyword at a word start", () => {
    expect(matchKeywords("is my tone ok")).toBe("sentiment");
    expect(matchKeywords("tell me about the stone age")).toBeNull();
  });
  it("misses and empty text return null", () => {
    expect(matchKeywords("what should I cook tonight")).toBeNull();
    expect(matchKeywords("   ")).toBeNull();
    expect(matchKeywords("?!")).toBeNull();
  });
  it("normalises case, punctuation and full-width letters", () => {
    expect(matchKeywords("ＳＥＮＴＩＭＥＮＴ please")).toBe("sentiment");
    expect(matchKeywords("SHARE-OF-VOICE?")).toBe("share");
  });
});
