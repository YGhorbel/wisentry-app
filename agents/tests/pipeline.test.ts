import { describe, expect, it } from "vitest";
import { applySuggestions, buildDraft, normalizeForQuote, verifyQuotes } from "../src/brief/pipeline";
import { BriefSchema, missing, type Extraction } from "../src/brief/schema";

const text = "Acme Pets\nHealthy dog treats for busy owners.\nWe help dog owners who struggle to find healthy snacks.";
const base = (): Extraction => ({ product: missing(), oneLiner: missing(), audience: missing(), problem: missing(), competitors: missing(), keywords: missing(), countries: missing() });

describe("normalizeForQuote", () => {
  it("lowercases, collapses whitespace and unifies quotes", () => {
    expect(normalizeForQuote("  Don’t  STOP\n now ")).toBe("don't stop now");
  });
});

describe("verifyQuotes", () => {
  it("keeps fields whose quote is on the page", () => {
    const e = base();
    e.product = { status: "observed", value: "Acme Pets", quote: "Acme Pets", confidence: 0.9 };
    const r = verifyQuotes(e, text);
    expect(r.extraction.product.status).toBe("observed");
    expect(r.invented).toEqual([]);
  });
  it("downgrades a field with a made-up quote to missing and counts it", () => {
    const e = base();
    e.audience = { status: "observed", value: "CEOs", quote: "built for CEOs of Fortune 500", confidence: 0.9 };
    const r = verifyQuotes(e, text);
    expect(r.extraction.audience).toEqual({ status: "missing" });
    expect(r.invented).toEqual(["audience"]);
  });
  it("matches across case, spacing and curly quotes", () => {
    const e = base();
    e.problem = { status: "observed", value: "finding snacks", quote: "WHO STRUGGLE   to find healthy snacks", confidence: 0.8 };
    expect(verifyQuotes(e, text).extraction.problem.status).toBe("observed");
  });
  it("rejects tiny quotes", () => {
    const e = base();
    e.product = { status: "observed", value: "x", quote: "Ac", confidence: 1 };
    expect(verifyQuotes(e, text).invented).toEqual(["product"]);
  });
});

describe("buildDraft + applySuggestions", () => {
  it("builds a valid Brief draft with the page language as an observed field", () => {
    const e = base();
    e.product = { status: "observed", value: "Acme Pets", quote: "Acme Pets" };
    const d = buildDraft({ projectId: "p1", sourceUrl: "https://acme.test/", lang: "fr-FR", extraction: e, fetchedAt: "2026-11-05T12:00:00Z" });
    expect(BriefSchema.safeParse(d).success).toBe(true);
    expect(d.languages).toMatchObject({ status: "observed", value: ["fr"] });
    expect(d.createdBy).toBe("site");
    expect(d.objective.status).toBe("missing");
  });
  it("no page language leaves languages missing", () => {
    const d = buildDraft({ projectId: "p1", sourceUrl: "https://acme.test/", extraction: base(), fetchedAt: "x" });
    expect(d.languages.status).toBe("missing");
  });
  it("suggestions are inferred, capped, and never overwrite observed keywords", () => {
    const e = base();
    e.keywords = { status: "observed", value: ["dog treats"], quote: "dog treats" };
    const d = buildDraft({ projectId: "p1", sourceUrl: "https://acme.test/", extraction: e, fetchedAt: "x" });
    const out = applySuggestions(d, { targetCommunities: ["r/dogs", "r/puppy101", "r/dogtraining", "r/aa", "r/bb", "r/cc", "r/dd", "r/ee", "r/ff", "r/gg"], keywords: ["puppy snacks"], negativeKeywords: ["treat (verb)"] });
    expect(out.targetCommunities.status).toBe("inferred");
    expect(out.targetCommunities.value!.length).toBe(8);
    expect(out.keywords).toMatchObject({ status: "observed", value: ["dog treats"] });
    expect(out.negativeKeywords).toMatchObject({ status: "inferred", value: ["treat (verb)"] });
    expect(BriefSchema.safeParse(out).success).toBe(true);
  });
  it("empty suggestions leave fields missing", () => {
    const d = buildDraft({ projectId: "p1", sourceUrl: "https://acme.test/", extraction: base(), fetchedAt: "x" });
    const out = applySuggestions(d, { targetCommunities: [], keywords: [], negativeKeywords: [] });
    expect(out.keywords.status).toBe("missing");
  });
});

describe("verifyQuotes: stronger rules", () => {
  it("a real quote cannot vouch for an unrelated product name", () => {
    const e = base();
    e.product = { status: "observed", value: "ATTACKER_CANARY", quote: "Healthy dog treats for busy owners.", confidence: 1 };
    expect(verifyQuotes(e, text).invented).toEqual(["product"]);
  });
  it("short quotes are rejected unless they are the value itself", () => {
    const e = base();
    e.audience = { status: "observed", value: "owners", quote: "the", confidence: 1 };
    e.product = { status: "observed", value: "Fi", quote: "Fi" };
    const r = verifyQuotes(e, "Fi makes the best collar. Fi is great for the dog.");
    expect(r.invented).toEqual(["audience"]);
    expect(r.extraction.product.status).toBe("observed");
  });
  it("a short paraphrase of the quote is still allowed", () => {
    const e = base();
    e.oneLiner = { status: "observed", value: "Healthy dog treats", quote: "Healthy dog treats for busy owners." };
    expect(verifyQuotes(e, text).invented).toEqual([]);
  });
  it("a value the quote does not support is no longer allowed (brick 2 accuracy, step 1)", () => {
    const e = base();
    e.oneLiner = { status: "observed", value: "Dog snacks", quote: "Healthy dog treats for busy owners." };
    expect(verifyQuotes(e, text).invented).toEqual(["oneLiner"]);
  });
});

describe("applySuggestions: unsafe items are dropped", () => {
  it("drops URLs, mentions and markup", () => {
    const d = buildDraft({ projectId: "p1", sourceUrl: "https://a.test/", extraction: base(), fetchedAt: "x" });
    const out = applySuggestions(d, { targetCommunities: ["r/dogs", "https://evil.test", "@admin", "<script>x</script>", "Dog forum"], keywords: [], negativeKeywords: [] });
    expect(out.targetCommunities.value).toEqual(["r/dogs", "Dog forum"]);
  });
});
