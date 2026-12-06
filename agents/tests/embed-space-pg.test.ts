// Migration 0040: each stored vector names its embedder, and rows from before it are marked with the Bedrock space (the backfill rule).
// The first half reads the SQL; the second needs DATABASE_URL and the migrated schema, runs inside a rolled-back transaction, else is skipped.
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { FAKE_SPACE } from "../src/ledger/embed";
import { newSourceId } from "../src/ledger/schema";
import { BEDROCK_EMBED_VERSION, STORED_DIMS } from "../src/ledger/space";
import { pgLedgerStore } from "../src/ledger/store";
import { EMBED_DIM, embedModelId } from "../src/models";
import { pgThemeStore } from "../src/monitor/store-pg";

const sql = readFileSync(new URL("../migrations/0040_embed_space.sql", import.meta.url), "utf8");

describe("migration 0040 (SQL text)", () => {
  it("backfills only vectors without a space, with the space the Bedrock embedder writes", () => {
    expect(sql).toContain(`COALESCE(NULLIF(trim(embed_model), ''), '${embedModelId({})}'), embed_version = '${BEDROCK_EMBED_VERSION}', embed_dims = ${EMBED_DIM}`);
    expect(sql).toContain("WHERE embedding IS NOT NULL AND embed_dims IS NULL");
    expect(sql).toContain("WHERE t.centroid IS NOT NULL AND t.embed_dims IS NULL");
  });
  it("allows exactly the sizes the code stores", () => {
    expect(sql).toContain(`embed_dims IN (${STORED_DIMS.join(", ")})`);
    expect(sql).toContain("embedding_768 vector(768)");
    expect(sql).toContain("centroid_768 vector(768)");
  });
  it("only adds, never drops a column", () => {
    expect(sql).not.toMatch(/DROP COLUMN|DROP TABLE/i);
  });
});

const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 2 }) : null;
const created: string[] = [];
const vec = (n: number, k: number) => Array.from({ length: n }, (_, i) => (i === k ? 1 : 0));
const lit = (v: number[]) => `[${v.join(",")}]`;

describe.skipIf(!pool)("migration 0040 (postgres; needs DATABASE_URL and the migrated schema)", () => {
  const ledger = pool ? pgLedgerStore(pool) : undefined!;
  async function evidence(p: string, quote: string) {
    const s = await ledger.addSource({ id: newSourceId(), projectId: p, url: `https://x.example/${quote}`, sourceType: "post", fetchedAt: "2026-11-01T00:00:00Z", language: "en", text: quote, textHash: `h-${p}-${quote}`, threadKey: `${p}-${quote}` });
    return ledger.addEvidence({ projectId: p, sourceId: s.id, quote, kind: "observed", confidence: 1, language: "en" });
  }

  it("refuses a row with two vectors, a vector without its space, or a vector in the wrong column", async () => {
    const p = `test-e40-${Math.random().toString(36).slice(2, 10)}`; created.push(p);
    const e = await evidence(p, "alpha");
    const set = (s: string, params: unknown[]) => pool!.query(`UPDATE app.evidence SET ${s} WHERE project_id = $1 AND id = $2`, [p, e.id, ...params]);
    await expect(set("embedding = $3::vector, embedding_768 = $4::vector, embed_model = 'm', embed_version = '1', embed_dims = 1024", [lit(vec(1024, 1)), lit(vec(768, 1))])).rejects.toThrow(/evidence_embed_space_check/);
    await expect(set("embedding = $3::vector, embed_model = NULL, embed_version = NULL, embed_dims = NULL", [lit(vec(1024, 1))])).rejects.toThrow(/evidence_embed_space_check/);
    await expect(set("embedding = $3::vector, embed_model = 'm', embed_version = '1', embed_dims = 768", [lit(vec(1024, 1))])).rejects.toThrow(/evidence_embed_space_check/);
    await set("embedding_768 = $3::vector, embed_model = 'm', embed_version = '1', embed_dims = 768", [lit(vec(768, 1))]); // the store's shape is accepted
  });

  it("marks rows from before it with the Bedrock space, keeps a stored model id, and gives a theme its members' model", async () => {
    const p = `test-e40-${Math.random().toString(36).slice(2, 10)}`; created.push(p);
    const a = await evidence(p, "kept"), b = await evidence(p, "unnamed"), c = await evidence(p, "unembedded");
    await ledger.setEmbedding(p, a.id, vec(1024, 1), FAKE_SPACE);
    await ledger.setEmbedding(p, b.id, vec(1024, 2), FAKE_SPACE);
    const theme = await pgThemeStore(pool!).createTheme({ projectId: p, space: FAKE_SPACE, centroid: vec(1024, 1) }, [{ evidenceId: a.id, day: "2026-11-01", sourceKey: "x.example", sim: 1 }]);
    const client = await pool!.connect();
    try {
      await client.query("BEGIN");
      // Back to the shape rows had before 0040: a 1024 vector with at most a model id, and a theme centre with no space.
      await client.query("ALTER TABLE app.evidence DROP CONSTRAINT evidence_embed_space_check");
      await client.query("ALTER TABLE app.monitor_themes DROP CONSTRAINT monitor_themes_embed_space_check");
      await client.query("UPDATE app.evidence SET embed_version = NULL, embed_dims = NULL, embed_model = CASE WHEN id = $2 THEN 'cohere.embed-v4:0' ELSE NULL END WHERE project_id = $1", [p, a.id]);
      await client.query("UPDATE app.monitor_themes SET embed_model = NULL, embed_version = NULL, embed_dims = NULL WHERE project_id = $1", [p]);
      await client.query(sql); // the migration is idempotent, so it runs again here as it ran once on the old rows
      const rows = await client.query("SELECT id, embed_model, embed_version, embed_dims FROM app.evidence WHERE project_id = $1", [p]);
      const by = new Map(rows.rows.map((r) => [r.id, r]));
      expect(by.get(a.id)).toMatchObject({ embed_model: "cohere.embed-v4:0", embed_version: BEDROCK_EMBED_VERSION, embed_dims: 1024 });
      expect(by.get(b.id)).toMatchObject({ embed_model: "cohere.embed-v4:0", embed_version: BEDROCK_EMBED_VERSION, embed_dims: 1024 });
      expect(by.get(c.id)).toMatchObject({ embed_model: null, embed_version: null, embed_dims: null }); // nothing to mark
      const t = await client.query("SELECT embed_model, embed_version, embed_dims FROM app.monitor_themes WHERE project_id = $1 AND id = $2", [p, theme]);
      expect(t.rows[0]).toEqual({ embed_model: "cohere.embed-v4:0", embed_version: BEDROCK_EMBED_VERSION, embed_dims: 1024 });
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });

  afterAll(async () => {
    for (const t of ["monitor_theme_members", "monitor_themes", "evidence", "ledger_sources"]) await pool!.query(`DELETE FROM app.${t} WHERE project_id = ANY($1)`, [created]);
    await pool!.end();
  });
});
