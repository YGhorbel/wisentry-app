// Founder chat step 3: drift guard. The CHECK lists in 0049 must match the zod enums, so a new group or reason cannot land in one only.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MISS_GROUPS, MISS_REASONS } from "../src/capability/schema";
import { WIDGETS_DATA } from "../src/registry/widgets-data";

const sql = readFileSync(new URL("../migrations/0049_capability_misses.sql", import.meta.url), "utf8");
const list = (col: string) => {
  const m = sql.match(new RegExp(`${col}\\s+text\\s+NOT NULL CHECK \\(${col} IN \\(([^)]*)\\)\\)`));
  return m ? m[1]!.split(",").map((s) => s.trim().replace(/^'|'$/g, "")) : null;
};

describe("0049 CHECK lists match the schema", () => {
  it("widget_group is WIDGET_GROUP_IDS plus none", () => { expect(list("widget_group")).toEqual([...MISS_GROUPS]); });
  it("reason is MISS_REASONS", () => { expect(list("reason")).toEqual([...MISS_REASONS]); });
  it("every mirrored widget id and none fit the closest_widget_id pattern", () => {
    const m = sql.match(/closest_widget_id ~ '([^']+)'/);
    expect(m).not.toBeNull();
    const re = new RegExp(m![1]!);
    for (const id of [...WIDGETS_DATA.map((w) => w.id), "none"]) expect(re.test(id), id).toBe(true);
  });
  it("has exactly the six id, enum, day and count columns", () => {
    const body = sql.match(/CREATE TABLE IF NOT EXISTS app\.capability_misses \(([\s\S]*?)\n\);/)![1]!;
    const cols = body.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("PRIMARY KEY")).map((l) => l.split(/\s+/)[0]);
    expect(cols).toEqual(["project_id", "day", "widget_group", "closest_widget_id", "reason", "n"]);
    expect(body).not.toMatch(/jsonb?|user_id|hash/i);
  });
});
