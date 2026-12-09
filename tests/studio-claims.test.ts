import { describe, expect, it } from "vitest";
import { ClaimsCheckSchema, SAMPLE_CLAIMS, claimLabel, viaLabel } from "@/lib/studio/claims";

const row = {
  promptText: "where can I buy a vitamin c serum", engineId: "chatgpt", day: "2026-11-10", surface: "api", claim: "Lumen ships only in Germany",
  label: "unverified", cause: "not_checked", facts: [{ text: "Countries: Germany, France", origin: "founder" }],
  citations: [{ url: "https://byrdie.com/a", title: "Byrdie", domain: "byrdie.com" }],
};
const body = {
  today: "2026-11-11", window: { from: "2026-10-13", to: "2026-11-11", days: 30 }, checked: false,
  counts: { supported: 0, contradicted: 0, unverified: 1 }, claims: [row],
};

describe("ClaimsCheckSchema", () => {
  it("accepts the agents body", () => expect(ClaimsCheckSchema.safeParse(body).success).toBe(true));
  it("rejects a stray field, a non-http citation or fact link, a bad label or cause, and a bad day", () => {
    const bad = [
      { ...body, email: "founder@example.com" },
      { ...body, claims: [{ ...row, answerId: "ans_x" }] },
      { ...body, claims: [{ ...row, citations: [{ ...row.citations[0], url: "javascript:alert(1)" }] }] },
      { ...body, claims: [{ ...row, facts: [{ text: "x", origin: "site", url: "data:text/html,x" }] }] },
      { ...body, claims: [{ ...row, label: "maybe" }] },
      { ...body, claims: [{ ...row, cause: "secret" }] },
      { ...body, claims: [{ ...row, facts: [{ text: "x", origin: "rival" }] }] },
      { ...body, today: "11/11/2026" },
      { ...body, window: { ...body.window, days: 12 } },
    ];
    for (const b of bad) expect(ClaimsCheckSchema.safeParse(b).success).toBe(false);
  });
});

describe("claims copy", () => {
  it("names every label in plain words and says how the answer was read", () => {
    expect(claimLabel({ label: "supported" })).toBe("Matches your facts");
    expect(claimLabel({ label: "contradicted" })).toBe("Contradicts your facts");
    expect(claimLabel({ label: "unverified", cause: "not_checked" })).toBe("Not checked yet");
    expect(claimLabel({ label: "unverified", cause: "no_facts" })).toBe("No facts to check against");
    for (const cause of ["unclear", "bad_verdict", "error", "budget"] as const) expect(claimLabel({ label: "unverified", cause })).toBe("Can't tell");
    expect(viaLabel("api")).toBe("via the API");
    expect(viaLabel("scraped")).toBe("via the engine's website");
  });
  it("keeps the sample valid and free of uniqueness claims", () => {
    expect(ClaimsCheckSchema.safeParse(SAMPLE_CLAIMS).success).toBe(true);
    expect(JSON.stringify(SAMPLE_CLAIMS)).not.toMatch(/\bonly\b|unique|first to|Revnu/i);
  });
});
