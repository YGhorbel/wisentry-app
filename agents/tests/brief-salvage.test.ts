import { describe, expect, it } from "vitest";
import { parseJsonLoose, salvageExtraction } from "../src/brief/salvage";

const obs = (value: unknown, quote = "Acme Pets") => ({ status: "observed", value, quote, confidence: 0.9 });
const base = {
  product: obs("Acme Pets"), oneLiner: { status: "missing" }, audience: { status: "missing" }, problem: { status: "missing" },
  competitors: { status: "missing" }, keywords: { status: "missing" }, countries: { status: "missing" },
};

describe("salvageExtraction", () => {
  it("treats empty placeholders under missing as missing (the Curology case)", () => {
    const text = "```json\n" + JSON.stringify({ ...base, competitors: { status: "missing", value: [], confidence: 0, quote: "" }, countries: { status: "missing", value: null, quote: null } }) + "\n```";
    const s = salvageExtraction(text)!;
    expect(s.extraction.competitors).toEqual({ status: "missing" });
    expect(s.extraction.countries).toEqual({ status: "missing" });
    expect(s.extraction.product).toMatchObject({ status: "observed", value: "Acme Pets" });
    expect(s.repairs).toEqual([{ field: "competitors", reason: "empty_placeholder" }, { field: "countries", reason: "empty_placeholder" }]);
  });
  it("drops only the field that breaks its own schema (the Streaks case)", () => {
    const longItem = "Available in English, Arabic, Czech, Danish, Dutch, Finnish, French, German, Greek, Hebrew, Hindi, Indonesian, Italian, Japanese and more.";
    const s = salvageExtraction(JSON.stringify({ ...base, countries: obs([longItem], longItem) }))!;
    expect(s.extraction.countries).toEqual({ status: "missing" });
    expect(s.extraction.product).toMatchObject({ status: "observed" });
    expect(s.repairs).toEqual([{ field: "countries", reason: "field_invalid" }]);
  });
  it("never keeps a value a missing field still carries, nor an observed field without a quote", () => {
    const s = salvageExtraction(JSON.stringify({ ...base, audience: { status: "missing", value: "busy parents" }, problem: { status: "observed", value: "x", quote: "" } }))!;
    expect(s.extraction.audience).toEqual({ status: "missing" });
    expect(s.extraction.problem).toEqual({ status: "missing" });
    expect(s.repairs.map((r) => `${r.field}:${r.reason}`)).toEqual(["audience:field_invalid", "problem:field_invalid"]);
  });
  it("marks absent fields and rejects an inferred status the extractor may not use", () => {
    const { countries: _c, ...noCountries } = base;
    const s = salvageExtraction(JSON.stringify({ ...noCountries, keywords: { status: "inferred", value: ["a"] } }))!;
    expect(s.repairs).toEqual(expect.arrayContaining([{ field: "countries", reason: "field_absent" }, { field: "keywords", reason: "field_invalid" }]));
  });
  it("returns null when the answer holds no extraction object", () => {
    expect(salvageExtraction("I cannot read this page.")).toBeNull();
    expect(salvageExtraction('{"product": {"status": "observed",')).toBeNull();
    expect(salvageExtraction(JSON.stringify({ hello: "world" }))).toBeNull();
    expect(salvageExtraction("[1,2]")).toBeNull();
  });
  it("parseJsonLoose reads plain, fenced and prose-wrapped JSON", () => {
    expect(parseJsonLoose('{"a":1}')).toEqual({ a: 1 });
    expect(parseJsonLoose('Here:\n```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseJsonLoose("nope")).toBeUndefined();
  });
});
