import { describe, expect, it } from "vitest";
import { hostFrom, slug } from "../src/visibility/names";

describe("visibility names", () => {
  it("hostFrom strips scheme, path and www", () => {
    expect(hostFrom("https://www.Lumen.example/x")).toBe("lumen.example");
    expect(hostFrom("lumen.example")).toBe("lumen.example");
  });
  it("hostFrom rejects plain names and spaces", () => {
    expect(hostFrom("Lumen")).toBeUndefined();
    expect(hostFrom("Lumen App")).toBeUndefined();
    expect(hostFrom("")).toBeUndefined();
  });
  it("slug lowercases, dashes and trims", () => {
    expect(slug("  Lumen & Co! ")).toBe("lumen-co");
    expect(slug("Café")).toBe("cafe");
  });
  it("slug falls back to x and caps at 80", () => {
    expect(slug("!!!")).toBe("x");
    expect(slug("a".repeat(120))).toHaveLength(80);
  });
});
