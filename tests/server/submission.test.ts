// @vitest-environment node
import { describe, expect, it } from "vitest";
import { parseSubmission } from "@/server/waitlist/submission";

const base = { url: "", idea: "", audience: "", country: "", model: "", stage: "", turnstileToken: "tok", company: "" };
const business = { ...base, email: "founder@example.com", mode: "business", url: "https://shop.example.com", country: "France", stage: "Building it" };
const idea = {
  ...base,
  email: "maker@example.com",
  mode: "idea",
  idea: "An app that plans weekly meals around a budget",
  audience: "Busy parents",
  country: "Tunisia",
  model: "Subscription",
};

describe("parseSubmission", () => {
  it("accepts valid business and idea submissions", () => {
    expect(parseSubmission(business).ok).toBe(true);
    expect(parseSubmission(idea).ok).toBe(true);
  });

  it("lowercases and trims email", () => {
    const r = parseSubmission({ ...business, email: "  Founder@Example.COM " });
    expect(r.ok && r.row.email).toBe("founder@example.com");
  });

  it("nulls fields the mode does not show", () => {
    const r = parseSubmission({ ...business, idea: "x".repeat(40), audience: "Parents", model: "Freemium" });
    expect(r.ok && [r.row.idea, r.row.audience, r.row.model]).toEqual([null, null, null]);
    const i = parseSubmission({ ...idea, url: "https://x.example.com", stage: "Building it" });
    expect(i.ok && [i.row.url, i.row.stage]).toEqual([null, null]);
  });

  it("trims kept text fields", () => {
    const r = parseSubmission({ ...idea, audience: "  Busy parents  " });
    expect(r.ok && r.row.audience).toBe("Busy parents");
  });

  it("rejects unknown mode, non-string fields and over-long ideas", () => {
    expect(parseSubmission({ ...business, mode: "admin" }).ok).toBe(false);
    expect(parseSubmission({ ...business, email: 42 }).ok).toBe(false);
    expect(parseSubmission({ ...idea, idea: "x".repeat(50_000) }).ok).toBe(false);
    expect(parseSubmission(null).ok).toBe(false);
    expect(parseSubmission("hello").ok).toBe(false);
  });

  it("returns field errors for invalid values", () => {
    const r = parseSubmission({ ...business, email: "nope" });
    expect(!r.ok && r.fieldErrors.email).toBeTruthy();
  });

  it("rejects over-long email, website and audience", () => {
    expect(parseSubmission({ ...business, email: `${"a".repeat(250)}@example.com` }).ok).toBe(false);
    expect(parseSubmission({ ...business, url: `https://example.com/${"a".repeat(2100)}` }).ok).toBe(false);
    expect(parseSubmission({ ...idea, audience: "a".repeat(301) }).ok).toBe(false);
    expect(parseSubmission({ ...idea, audience: "a".repeat(300) }).ok).toBe(true);
  });

  it("flags a filled honeypot and passes the token through", () => {
    const r = parseSubmission({ ...business, company: "Acme" });
    expect(r.ok && r.honeypot).toBe(true);
    const clean = parseSubmission(business);
    expect(clean.ok && [clean.honeypot, clean.turnstileToken]).toEqual([false, "tok"]);
  });

  it("rejects a stage, model or country outside the allowed lists", () => {
    expect(parseSubmission({ ...business, stage: "Unicorn" }).ok).toBe(false);
    expect(parseSubmission({ ...idea, model: "Crypto" }).ok).toBe(false);
    expect(parseSubmission({ ...business, country: "Atlantis" }).ok).toBe(false);
  });
});
