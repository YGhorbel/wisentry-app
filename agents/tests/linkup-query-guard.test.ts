import { describe, expect, it } from "vitest";
import type { SearchBody } from "../src/linkup/client";
import { linkupQuery, PrivateQueryInput, PUBLIC_QUERY_FIELDS, type QueryPart } from "../src/linkup/query-guard";

/** H32b: Linkup may train on prompts (terms 6.5), so a query is built only from public inputs. */
describe("linkup query guard", () => {
  it("joins public parts into one query", () => {
    expect(linkupQuery([{ field: "community", text: "r/budget" }, { field: "keyword", text: "budget app" }])).toBe("r/budget budget app");
    expect(linkupQuery([{ field: "brand", text: "Acme" }, { field: "fixed", text: "pricing plans about company" }])).toBe("Acme pricing plans about company");
  });

  it("lists only public fields", () => {
    expect([...PUBLIC_QUERY_FIELDS].sort()).toEqual(["brand", "category", "community", "competitor", "domain", "fixed", "keyword", "prompt"]);
  });

  it.each(["gsc_row", "ga4_row", "upload", "memory", "email"])("refuses a part from %s and names the field, not the text", (field) => {
    const parts = [{ field: "keyword", text: "budget app" }, { field, text: "secret founder query" }] as unknown as QueryPart[];
    let err: unknown;
    try { linkupQuery(parts); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(PrivateQueryInput);
    expect(String((err as Error).message)).toContain(field);
    expect(String((err as Error).message)).not.toContain("secret founder query");
  });

  it("refuses an empty query", () => {
    expect(() => linkupQuery([])).toThrow(PrivateQueryInput);
    expect(() => linkupQuery([{ field: "keyword", text: "  " }])).toThrow(PrivateQueryInput);
  });

  it("a plain string is not a Linkup query (checked by the typecheck)", () => {
    // @ts-expect-error SearchBody.q accepts only the output of linkupQuery
    const body: SearchBody = { q: "raw string", depth: "fast", outputType: "searchResults" };
    expect(body.q).toBe("raw string");
  });
});
