// A10: the ledger knows review and news sources, and the monitor themes post, review and news evidence (never a company's own page).
import { readFileSync, readdirSync } from "node:fs";
import type pg from "pg";
import { describe, expect, it } from "vitest";
import { SourceType } from "../src/ledger/schema";
import { FAKE_SPACE } from "../src/ledger/embed";
import { THEMED_SOURCE_TYPES, pgPendingPosts } from "../src/monitor/store-pg";

describe("source types", () => {
  it("lists review and news next to the old values", () => {
    expect([...SourceType.options].sort()).toEqual(["answer", "fixture", "linkup", "news", "page", "post", "review"]);
  });

  it("the latest migration that touches the check allows exactly the schema's values", () => {
    const dir = new URL("../migrations/", import.meta.url);
    const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
    const touching = files.filter((f) => readFileSync(new URL(f, dir), "utf8").includes("ledger_sources_source_type_check"));
    expect(touching.at(-1)).toMatch(/^0025_/);
    const sql = readFileSync(new URL(touching.at(-1)!, dir), "utf8");
    const allowed = [...sql.slice(sql.indexOf("CHECK")).matchAll(/'([a-z]+)'/g)].map((m) => m[1]!).sort();
    expect(allowed).toEqual([...SourceType.options].sort());
    expect(sql).toMatch(/DROP CONSTRAINT IF EXISTS ledger_sources_source_type_check/);
  });
});

describe("monitor input filter", () => {
  it("themes post, review and news, and never a plain page", () => {
    expect([...THEMED_SOURCE_TYPES].sort()).toEqual(["news", "post", "review"]);
    expect(THEMED_SOURCE_TYPES).not.toContain("page");
  });

  it("the pending query passes exactly those types to Postgres", async () => {
    const seen: { sql: string; params: unknown[] }[] = [];
    const pool = { query: async (sql: string, params: unknown[]) => { seen.push({ sql, params }); return { rows: [{ id: "ev_1" }] }; } } as unknown as pg.Pool;
    expect(await pgPendingPosts(pool)("p1", 50, FAKE_SPACE)).toEqual(["ev_1"]);
    expect(seen[0]!.sql).toContain("s.source_type = ANY($2::text[])");
    expect(seen[0]!.sql).not.toContain("= 'post'");
    // The embedder's space is bound too: only rows stored in it are pending.
    expect(seen[0]!.sql).toContain("e.embed_model = $4 AND e.embed_version = $5 AND e.embed_dims = $6 AND e.embedding IS NOT NULL");
    expect(seen[0]!.params).toEqual(["p1", [...THEMED_SOURCE_TYPES], 50, FAKE_SPACE.model, FAKE_SPACE.version, FAKE_SPACE.dims]);
  });

  it("with no embedder (no space) nothing is pending and Postgres is not asked", async () => {
    const pool = { query: async () => { throw new Error("not called"); } } as unknown as pg.Pool;
    expect(await pgPendingPosts(pool)("p1", 50)).toEqual([]);
  });
});
