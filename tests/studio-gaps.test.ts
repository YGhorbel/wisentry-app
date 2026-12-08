import { describe, expect, it } from "vitest";
import { GapListSchema, SAMPLE_GAPS, sourceLabelCopy } from "@/lib/studio/gaps";

const source = { domain: "byrdie.com", label: "earned", citations: 3, questions: 2, urls: [{ url: "https://byrdie.com/a", title: "Byrdie", count: 2 }] };
const gap = {
  promptText: "best vitamin c serum", tags: ["compare"], answers: 2, gapAnswers: 1, lastDay: "2026-11-10",
  engines: [{ engineId: "chatgpt", surface: "api" }], competitors: ["Glow"],
  sources: [{ domain: "glow.example", label: "competitor", count: 1, urls: [{ url: "https://glow.example/x", title: "Glow" }] }],
};
const body = {
  today: "2026-11-11", window: { from: "2026-10-13", to: "2026-11-11", days: 30 },
  answers: 2, questions: 2, gapQuestions: 1, ownedDomains: ["lumen.example"], counts: { owned: 1, earned: 3, competitor: 1 },
  sources: [source], gaps: [gap],
};

describe("GapListSchema", () => {
  it("accepts the agents body", () => expect(GapListSchema.safeParse(body).success).toBe(true));
  it("rejects a stray field, an id, a non-http link, a bad label or surface, and a bad day", () => {
    const bad = [
      { ...body, email: "founder@example.com" },
      { ...body, gaps: [{ ...gap, promptId: "prm_x" }] },
      { ...body, sources: [{ ...source, urls: [{ ...source.urls[0], url: "javascript:alert(1)" }] }] },
      { ...body, gaps: [{ ...gap, sources: [{ ...gap.sources[0], urls: [{ url: "data:text/html,x", title: "x" }] }] }] },
      { ...body, sources: [{ ...source, label: "partner" }] },
      { ...body, gaps: [{ ...gap, engines: [{ engineId: "chatgpt", surface: "browser" }] }] },
      { ...body, counts: { ...body.counts, rival: 1 } },
      { ...body, today: "11/11/2026" },
      { ...body, window: { ...body.window, days: 12 } },
    ];
    for (const b of bad) expect(GapListSchema.safeParse(b).success).toBe(false);
  });
});

describe("gaps copy", () => {
  it("names each source label in plain words", () => {
    expect(sourceLabelCopy("owned")).toBe("Your site");
    expect(sourceLabelCopy("earned")).toBe("Third-party");
    expect(sourceLabelCopy("competitor")).toBe("Competitor site");
  });
  it("keeps the sample valid, on example domains and free of uniqueness claims", () => {
    expect(GapListSchema.safeParse(SAMPLE_GAPS).success).toBe(true);
    const text = JSON.stringify(SAMPLE_GAPS);
    expect(text).not.toMatch(/\bonly\b|unique|first to|Revnu/i);
    for (const url of text.match(/https?:\/\/[^"]+/g) ?? []) expect(new URL(url).hostname).toMatch(/(^|\.)example\.(com|org|net)$/);
  });
});
