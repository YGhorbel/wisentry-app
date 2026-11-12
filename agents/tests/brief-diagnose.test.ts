import { describe, expect, it } from "vitest";
import { diagnoseUnparsed } from "../src/brief/diagnose";

const good = { product: { status: "observed", value: "Acme", quote: "Acme", confidence: 0.9 }, oneLiner: { status: "missing" }, audience: { status: "missing" }, problem: { status: "missing" }, competitors: { status: "missing" }, keywords: { status: "missing" }, countries: { status: "missing" } };

describe("diagnoseUnparsed", () => {
  it("a clean, valid answer has no issues", () => {
    expect(diagnoseUnparsed(JSON.stringify(good))).toMatchObject({ fenced: false, proseAround: false, json: "ok", schemaIssues: [] });
  });
  it("spots a code fence and prose around the JSON, and parses after trimming", () => {
    const d = diagnoseUnparsed("Here is the extraction:\n```json\n" + JSON.stringify(good) + "\n```");
    expect(d).toMatchObject({ fenced: true, proseAround: true, json: "ok_after_trim", schemaIssues: [] });
  });
  it("reports schema problems as paths and codes, never values", () => {
    const d = diagnoseUnparsed(JSON.stringify({ ...good, product: { status: "observed", value: "Secret Brand", confidence: 2 } }));
    expect(d.json).toBe("ok");
    expect(d.schemaIssues.length).toBeGreaterThan(0);
    expect(d.schemaIssues.every((i) => i.path.startsWith("product"))).toBe(true);
    expect(JSON.stringify(d)).not.toContain("Secret Brand");
  });
  it("tells broken JSON from no JSON at all", () => {
    expect(diagnoseUnparsed('{"product": {"status": "observed",').json).toBe("invalid");
    expect(diagnoseUnparsed("I cannot read this page.").json).toBe("none");
  });
});
