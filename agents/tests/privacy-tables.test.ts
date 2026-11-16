import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PROJECT_TABLES } from "../src/privacy/tables";

const dir = new URL("../migrations/", import.meta.url);
const sql = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort().map((f) => readFileSync(new URL(f, dir), "utf8")).join("\n");
const tables = [...sql.matchAll(/CREATE TABLE IF NOT EXISTS app\.(\w+) \(([\s\S]*?)\n\);/g)].map((m) => ({ name: m[1]!, body: m[2]! }));
const withProject = tables.filter((t) => /^\s*project_id\b/m.test(t.body)).map((t) => t.name);

describe("data deletion covers every project table", () => {
  it("lists exactly the app tables that have a project_id column", () => {
    expect([...PROJECT_TABLES].sort()).toEqual([...withProject].sort());
  });
  it("lists no table twice", () => { expect(new Set(PROJECT_TABLES).size).toBe(PROJECT_TABLES.length); });
  it("lists a table before every table it points at, so a delete never hits a foreign key", () => {
    const at = (t: string) => PROJECT_TABLES.indexOf(t as never);
    for (const t of tables) for (const m of t.body.matchAll(/REFERENCES app\.(\w+)/g)) {
      const parent = m[1]!;
      if (at(t.name) < 0 || at(parent) < 0 || parent === t.name) continue;
      expect(at(t.name), `${t.name} must come before ${parent}`).toBeLessThan(at(parent));
    }
  });
  it("every CREATE TABLE in the migrations is seen by this check (none is spelled another way)", () => {
    const all = [...sql.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?app\.(\w+)/g)].map((m) => m[1]);
    expect(all.length).toBe(tables.length);
  });
});
