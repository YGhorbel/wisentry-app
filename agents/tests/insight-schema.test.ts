import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DraftClaimSchema, InsightAnswerSchema, confidenceOf, newInsightId, newInsightRunId, newThemeId, INSIGHT_ID_RE, INSIGHT_RUN_ID_RE, THEME_ID_RE } from "../src/insights/schema";

const draft = { text: "People want a shared budget", claimType: "segment", evidenceIds: ["ev_aaaaaaaaaaaaaaaaaaaa"], strength: "strong", kind: "observed" };

describe("insight contracts", () => {
  it("draft claim schema rejects extra keys and more than 12 claims", () => {
    expect(DraftClaimSchema.safeParse(draft).success).toBe(true);
    expect(DraftClaimSchema.safeParse({ ...draft, extra: 1 }).success).toBe(false);
    expect(DraftClaimSchema.safeParse({ ...draft, kind: "hypothesised" }).success).toBe(false);
    expect(InsightAnswerSchema.safeParse({ claims: Array.from({ length: 12 }, () => draft) }).success).toBe(true);
    expect(InsightAnswerSchema.safeParse({ claims: Array.from({ length: 13 }, () => draft) }).success).toBe(false);
    expect(InsightAnswerSchema.safeParse({ claims: [], more: 1 }).success).toBe(false);
  });
  it("insight confidence follows status and strength", () => {
    expect(confidenceOf("verified", "strong")).toBe("high");
    expect(confidenceOf("verified", "moderate")).toBe("medium");
    expect(confidenceOf("downgraded", "moderate")).toBe("medium");
    expect(confidenceOf("downgraded", "weak")).toBe("low");
    expect(confidenceOf("verified", "weak")).toBe("low");
  });
  it("ids have their prefixes", () => {
    expect(INSIGHT_RUN_ID_RE.test(newInsightRunId())).toBe(true);
    expect(THEME_ID_RE.test(newThemeId())).toBe(true);
    expect(INSIGHT_ID_RE.test(newInsightId())).toBe(true);
  });
});

describe("migration 0007", () => {
  const sql = readFileSync(new URL("../migrations/0007_insights.sql", import.meta.url), "utf8");
  it("is idempotent", () => {
    for (const m of sql.matchAll(/CREATE (TABLE|INDEX|SCHEMA)\s+(IF NOT EXISTS)?/gi)) expect(m[2]).toBeTruthy();
  });
  it("keys every table by project", () => {
    const tables = [...sql.matchAll(/CREATE TABLE IF NOT EXISTS (app\.\w+) \(([\s\S]*?)\n\);/g)];
    expect(tables.length).toBe(3);
    for (const [, name, body] of tables) expect(body, name).toMatch(/project_id/);
  });
});
