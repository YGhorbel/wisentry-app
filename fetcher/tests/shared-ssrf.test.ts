import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const strip = (s: string) => s.replace(/^\/\/ KEEP IN SYNC.*\n/, "");

// Skipped inside the Docker build, where agents/ is not present.
describe.each(["ssrf", "robots"])("%s.ts copy", (name) => {
  const agents = new URL(`../../agents/src/brief/${name}.ts`, import.meta.url);
  const mine = new URL(`../src/${name}.ts`, import.meta.url);
  it.skipIf(!existsSync(agents))(`matches agents/src/brief/${name}.ts apart from the sync header`, () => {
    expect(strip(readFileSync(mine, "utf8"))).toBe(strip(readFileSync(agents, "utf8")));
  });
});
