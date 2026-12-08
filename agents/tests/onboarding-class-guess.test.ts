// C4 of ADR #179 (Q14): the Guide proposes a class from the Brief with a word heuristic, no model. The founder always confirms it.
import { describe, expect, it } from "vitest";
import { emptyBrief, type Brief } from "../src/brief/schema";
import { guessClass, orderClasses } from "../src/onboarding/class-guess";

const said = (v: Partial<Record<"product" | "oneLiner" | "audience" | "problem", string>>, keywords: string[] = []): Brief => {
  let b = emptyBrief({ projectId: "p1", createdBy: "guide" });
  for (const [k, value] of Object.entries(v)) b = { ...b, [k]: { status: "confirmed", value } };
  if (keywords.length) b = { ...b, keywords: { status: "confirmed", value: keywords } };
  return b;
};

describe("guessClass", () => {
  it("an explicit class word wins", () => {
    expect(guessClass(said({ oneLiner: "A B2B tool for parents" }))).toBe("b2b");
    expect(guessClass(said({ oneLiner: "B2B2C payments for clinics and their patients" }))).toBe("b2b2c");
    expect(guessClass(said({ product: "a b2c app" }))).toBe("b2c");
  });
  it("business words point to b2b", () => {
    expect(guessClass(said({ audience: "Small business owners and their sales teams" }))).toBe("b2b");
    expect(guessClass(said({ product: "Invoicing SaaS for agencies" }))).toBe("b2b");
  });
  it("consumer words point to b2c", () => {
    expect(guessClass(said({ audience: "Parents of toddlers" }))).toBe("b2c");
    expect(guessClass(said({ problem: "Students forget their homework" }))).toBe("b2c");
  });
  it("a marketplace, or business and consumer words together, point to b2b2c", () => {
    expect(guessClass(said({ product: "A marketplace for home cleaning" }))).toBe("b2b2c");
    expect(guessClass(said({ audience: "Gyms and their members" }))).toBe("b2b2c");
  });
  it("reads keywords too", () => {
    expect(guessClass(said({}, ["crm", "pipeline"]))).toBe("b2b");
  });
  it("nothing to go on gives null, and words inside other words do not count", () => {
    expect(guessClass(emptyBrief({ projectId: "p1", createdBy: "guide" }))).toBeNull();
    expect(guessClass(said({ product: "Something new" }))).toBeNull();
    expect(guessClass(said({ product: "Teamwork mugs" }))).toBeNull(); // "team" inside "teamwork" is not a business word
  });
});

describe("orderClasses", () => {
  it("puts the proposal first and keeps the rest in class order", () => {
    expect(orderClasses("b2b")).toEqual(["b2b", "b2c", "b2b2c"]);
    expect(orderClasses(null)).toEqual(["b2c", "b2b", "b2b2c"]);
  });
});
