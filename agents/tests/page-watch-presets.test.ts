import { describe, expect, it } from "vitest";
import { CHANGE_TYPES, changeTypeOf, draftReply, TEMPLATE_KEYS } from "../src/pagewatch/drafts";
import { PAGE_KINDS, PRESETS, pageKindOf, presetSuggestions } from "../src/pagewatch/presets";
import { MAX_WATCHES_PER_PROJECT } from "../src/pagewatch/run";

const rival = { id: "ent_rival", kind: "competitor" as const, name: "Rivalco", aliases: [], domains: ["www.rivalco.example", "rivalco.example"], enabled: true };

describe("watch presets (#177 item 3)", () => {
  it("has four presets, pricing, changelog, homepage and integrations, each a page kind with URL hints, and fits the watch cap", () => {
    expect(PRESETS.map((p) => p.kind)).toEqual(["pricing", "changelog", "homepage", "integrations"]);
    for (const p of PRESETS) {
      expect(p.label.length).toBeGreaterThan(0);
      expect(p.paths.length).toBeGreaterThan(0);
      for (const path of p.paths) expect(path.startsWith("/")).toBe(true);
    }
    expect(PRESETS.length).toBeLessThanOrEqual(MAX_WATCHES_PER_PROJECT);
    expect(PAGE_KINDS).toEqual(["pricing", "changelog", "homepage", "integrations", "other"]);
  });

  it("infers the page kind from the path only, and falls back to other", () => {
    expect(pageKindOf("https://rivalco.example/pricing")).toBe("pricing");
    expect(pageKindOf("https://rivalco.example/en/plans/")).toBe("pricing");
    expect(pageKindOf("https://rivalco.example/changelog")).toBe("changelog");
    expect(pageKindOf("https://rivalco.example/release-notes/2026")).toBe("changelog");
    expect(pageKindOf("https://rivalco.example/")).toBe("homepage");
    expect(pageKindOf("https://rivalco.example")).toBe("homepage");
    expect(pageKindOf("https://rivalco.example/integrations/slack")).toBe("integrations");
    expect(pageKindOf("https://rivalco.example/blog/pricing-thoughts")).toBe("other");
    expect(pageKindOf("https://pricing.example/about")).toBe("other");
    expect(pageKindOf("not a url")).toBe("other");
  });

  it("suggests https URLs on the competitor's first domain, never confirmed, and nothing for a brand or a disabled entity", () => {
    const s = presetSuggestions(rival);
    expect(s.map((x) => x.kind)).toEqual(["pricing", "changelog", "homepage", "integrations"]);
    expect(s[0]).toEqual({ kind: "pricing", label: "Pricing", urls: ["https://rivalco.example/pricing", "https://rivalco.example/plans"], confirmed: false });
    expect(s.find((x) => x.kind === "homepage")!.urls).toEqual(["https://rivalco.example/"]);
    for (const x of s) for (const u of x.urls) { expect(u.startsWith("https://rivalco.example/")).toBe(true); expect(pageKindOf(u)).toBe(x.kind); }
    expect(presetSuggestions({ ...rival, kind: "brand" })).toEqual([]);
    expect(presetSuggestions({ ...rival, enabled: false })).toEqual([]);
    expect(presetSuggestions({ ...rival, domains: [] })).toEqual([]);
  });
});

describe("drafted reply templates (no model)", () => {
  it("reads a price change from money or plan words on a pricing page, otherwise new text", () => {
    expect(changeTypeOf("pricing", ["Pro plan now $29 per month"])).toBe("price");
    expect(changeTypeOf("pricing", ["Starter is 19 € a month"])).toBe("price");
    expect(changeTypeOf("pricing", ["We now offer a free trial for everyone"])).toBe("new_text");
    expect(changeTypeOf("changelog", ["Pro plan now $29 per month"])).toBe("new_text");
    expect(changeTypeOf("pricing", [])).toBe("new_text");
    expect(CHANGE_TYPES).toEqual(["price", "new_text"]);
  });

  it("gives exactly one draft per page kind and change type, labelled a draft, with the competitor name and no invented numbers", () => {
    expect(TEMPLATE_KEYS.length).toBe(PAGE_KINDS.length * CHANGE_TYPES.length);
    for (const kind of PAGE_KINDS) for (const type of CHANGE_TYPES) {
      const d = draftReply(kind, type, "Rivalco");
      expect(d.status).toBe("draft");
      expect(d.templateKey).toBe(`${kind}.${type}`);
      expect(TEMPLATE_KEYS).toContain(d.templateKey);
      expect(d.text).toContain("Rivalco");
      expect(d.text).not.toMatch(/\d|\$|€|£/);
      expect(d.text.length).toBeLessThanOrEqual(400);
    }
  });

  it("is the same text for the same key (a template, not a model), and trims a long or odd name", () => {
    expect(draftReply("pricing", "price", "Rivalco")).toEqual(draftReply("pricing", "price", "Rivalco"));
    const long = draftReply("homepage", "new_text", `  ${"x".repeat(200)}  `);
    expect(long.text).toContain("x".repeat(80));
    expect(long.text).not.toContain("x".repeat(81));
    expect(draftReply("homepage", "new_text", "   ").text).toContain("This competitor");
  });
});
