import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { EMBED_DIM } from "../src/models";
import { FAKE_SPACE } from "../src/ledger/embed";
import { memoryLedgerStore, pgLedgerStore, type LedgerStore } from "../src/ledger/store";
import { newClaimId, newEvidenceId, newSourceId, type SourceDoc } from "../src/ledger/schema";

const TEXT = "I love the app but honestly it is too expensive for what it does. Cancel was easy.";
const vec = (seed: number): number[] => Array.from({ length: EMBED_DIM }, (_, i) => Math.sin(seed * (i + 1)));
const source = (projectId: string, over: Partial<SourceDoc> = {}): SourceDoc => ({
  id: newSourceId(), projectId, url: "https://example.com/t/1", sourceType: "fixture", fetchedAt: "2026-11-01T00:00:00Z",
  text: TEXT, textHash: `h-${projectId}-${over.text ?? "a"}`, threadKey: "t1", ...over,
});

function contract(name: string, make: () => Promise<{ store: LedgerStore; a: string; b: string }>) {
  describe(name, () => {
    it("stores a source once per text hash and returns the existing one on a duplicate", async () => {
      const { store, a } = await make();
      const s1 = await store.addSource(source(a));
      const s2 = await store.addSource(source(a)); // same hash, new id
      expect(s2.id).toBe(s1.id);
      expect((await store.getSources(a, [s1.id])).get(s1.id)?.text).toBe(TEXT);
    });

    it("pendingEmbeddings can be scoped to one project", async () => {
      const { store, a, b } = await make();
      for (const p of [a, b]) { const s = await store.addSource(source(p)); await store.addEvidence({ projectId: p, sourceId: s.id, quote: "too expensive", kind: "observed", confidence: 0.9, language: "en" }); }
      expect((await store.pendingEmbeddings(50, a)).every((x) => x.projectId === a)).toBe(true);
      expect((await store.pendingEmbeddings(50, a)).length).toBe(1);
      expect((await store.pendingEmbeddings(50)).filter((x) => x.projectId === a || x.projectId === b).length).toBe(2);
    });

    it("computes the span, refuses a quote that is not in the source, and dedups by content hash", async () => {
      const { store, a } = await make();
      const s = await store.addSource(source(a));
      const ev = await store.addEvidence({ projectId: a, sourceId: s.id, quote: "too expensive", kind: "observed", confidence: 0.9, language: "en" });
      expect(TEXT.slice(ev.spanStart, ev.spanEnd)).toBe("too expensive");
      const again = await store.addEvidence({ projectId: a, sourceId: s.id, quote: "too expensive", kind: "observed", confidence: 0.5 });
      expect(again.id).toBe(ev.id);
      await expect(store.addEvidence({ projectId: a, sourceId: s.id, quote: "totally invented words", kind: "observed", confidence: 1 })).rejects.toThrow(/not in the source/);
    });

    it("never resolves ids across projects", async () => {
      const { store, a, b } = await make();
      const s = await store.addSource(source(a, { text: "Project A only text about shipping delays." }));
      const ev = await store.addEvidence({ projectId: a, sourceId: s.id, quote: "shipping delays", kind: "observed", confidence: 1 });
      expect([...(await store.knownIds(a, [ev.id]))]).toEqual([ev.id]);
      expect((await store.knownIds(b, [ev.id])).size).toBe(0);
      expect((await store.getEvidence(b, [ev.id])).size).toBe(0);
      expect((await store.getSources(b, [s.id])).size).toBe(0);
      await expect(store.addEvidence({ projectId: b, sourceId: s.id, quote: "shipping delays", kind: "observed", confidence: 1 })).rejects.toThrow();
    });

    it("answers unknown, malformed and empty id lists without touching other rows", async () => {
      const { store, a } = await make();
      expect((await store.knownIds(a, [])).size).toBe(0);
      expect((await store.knownIds(a, [newEvidenceId(), "evidence-7", "'; DROP TABLE x; --"])).size).toBe(0);
    });

    it("saves claims, links only known evidence, and is idempotent", async () => {
      const { store, a } = await make();
      const s = await store.addSource(source(a, { text: "Claim source text: the price is too high for students." }));
      const ev = await store.addEvidence({ projectId: a, sourceId: s.id, quote: "price is too high", kind: "observed", confidence: 0.8 });
      const claim = { id: newClaimId(), text: "Students find it pricey", claimType: "objection" as const, evidenceIds: [ev.id, newEvidenceId()], strength: "moderate" as const, kind: "observed" as const, status: "rejected" as const, caveats: [], reasons: ["unknown_evidence_id" as const] };
      await store.saveClaims(a, "run1", [claim]);
      await store.saveClaims(a, "run1", [{ ...claim, status: "downgraded", reasons: [] }]);
      const got = await store.getClaims(a, "run1");
      expect(got).toHaveLength(1);
      expect(got[0]).toMatchObject({ id: claim.id, status: "downgraded", evidenceIds: claim.evidenceIds });
      expect(await store.getClaims(a, "other-run")).toHaveLength(0);
    });

    it("lists pending embeddings, rejects a wrong-size vector, and orders neighbours by cosine", async () => {
      const { store, a, b } = await make();
      const s = await store.addSource(source(a, { text: "alpha beta gamma delta epsilon zeta eta theta" }));
      const e1 = await store.addEvidence({ projectId: a, sourceId: s.id, quote: "alpha beta", kind: "observed", confidence: 1 });
      const e2 = await store.addEvidence({ projectId: a, sourceId: s.id, quote: "gamma delta", kind: "observed", confidence: 1 });
      const pending = (await store.pendingEmbeddings(1000)).filter((p) => p.projectId === a).map((p) => p.id);
      expect(pending).toEqual(expect.arrayContaining([e1.id, e2.id]));
      await expect(store.setEmbedding(a, e1.id, [0.1, 0.2], FAKE_SPACE)).rejects.toThrow(/dimension/);
      await store.setEmbedding(a, e1.id, vec(1), FAKE_SPACE);
      await store.setEmbedding(a, e2.id, vec(3), FAKE_SPACE);
      expect((await store.pendingEmbeddings(1000)).some((p) => p.id === e1.id)).toBe(false);
      const near = await store.nearest(a, vec(1), 2, FAKE_SPACE);
      expect(near.map((n) => n.id)).toEqual([e1.id, e2.id]);
      expect(near[0].score).toBeGreaterThan(near[1].score);
      expect(await store.nearest(b, vec(1), 2, FAKE_SPACE)).toEqual([]);
    });

    it("still returns k neighbours when another project has many closer vectors", async () => {
      const { store, a, b } = await make();
      const sb = await store.addSource(source(b, { text: Array.from({ length: 80 }, (_, i) => `noise${i}`).join(" ") }));
      for (let i = 0; i < 80; i++) {
        const ev = await store.addEvidence({ projectId: b, sourceId: sb.id, quote: `noise${i}`, kind: "observed", confidence: 1 });
        await store.setEmbedding(b, ev.id, vec(1 + i * 1e-4), FAKE_SPACE); // all nearly identical to the query
      }
      const sa = await store.addSource(source(a, { text: "far one far two" }));
      const f1 = await store.addEvidence({ projectId: a, sourceId: sa.id, quote: "far one", kind: "observed", confidence: 1 });
      const f2 = await store.addEvidence({ projectId: a, sourceId: sa.id, quote: "far two", kind: "observed", confidence: 1 });
      await store.setEmbedding(a, f1.id, vec(40), FAKE_SPACE);
      await store.setEmbedding(a, f2.id, vec(50), FAKE_SPACE);
      const near = await store.nearest(a, vec(1), 2, FAKE_SPACE);
      expect(near.map((n) => n.id).sort()).toEqual([f1.id, f2.id].sort());
    }, 60_000);

    it("throws instead of truncating when a lookup has too many ids", async () => {
      const { store, a } = await make();
      const many = Array.from({ length: 501 }, newSourceId);
      await expect(store.getSources(a, many)).rejects.toThrow(/too many ids/);
      await expect(store.getEvidence(a, Array.from({ length: 501 }, newEvidenceId))).rejects.toThrow(/too many ids/);
    });

    it("a re-save in the same run replaces every field and the evidence links", async () => {
      const { store, a } = await make();
      const s = await store.addSource(source(a, { text: "re-save text one two three four" }));
      const e1 = await store.addEvidence({ projectId: a, sourceId: s.id, quote: "one two", kind: "observed", confidence: 1 });
      const e2 = await store.addEvidence({ projectId: a, sourceId: s.id, quote: "three four", kind: "observed", confidence: 1 });
      const base = { id: newClaimId(), text: "first", claimType: "fact" as const, evidenceIds: [e1.id], strength: "strong" as const, kind: "observed" as const, status: "verified" as const, caveats: [], reasons: [] };
      await store.saveClaims(a, "run-x", [base]);
      await store.saveClaims(a, "run-x", [{ ...base, text: "second", strength: "weak", kind: "inferred", status: "downgraded", evidenceIds: [e2.id] }]);
      expect((await store.getClaims(a, "run-x"))[0]).toMatchObject({ text: "second", strength: "weak", kind: "inferred", status: "downgraded", evidenceIds: [e2.id] });
    });

    it("refuses to overwrite a claim saved in another run", async () => {
      const { store, a } = await make();
      const claim = { id: newClaimId(), text: "x", claimType: "fact" as const, evidenceIds: [newEvidenceId()], strength: "weak" as const, kind: "inferred" as const, status: "rejected" as const, caveats: [], reasons: ["unknown_evidence_id" as const] };
      await store.saveClaims(a, "run-1", [claim]);
      await expect(store.saveClaims(a, "run-2", [{ ...claim, status: "verified", reasons: [] }])).rejects.toThrow(/another (run|project)/);
      expect((await store.getClaims(a, "run-1"))[0].status).toBe("rejected");
    });

    it("searchEvidence filters by language, window and kind", async () => {
      const { store, a } = await make();
      const text = "uno dos tres cuatro cinco seis siete ocho";
      const s = await store.addSource(source(a, { text, textHash: `h-${a}-search`, language: "es" }));
      const mk = (quote: string, o: { language?: string; publishedAt?: string; kind?: "observed" | "inferred" }) =>
        store.addEvidence({ projectId: a, sourceId: s.id, quote, kind: o.kind ?? "observed", confidence: 0.8, language: o.language, publishedAt: o.publishedAt });
      const e1 = await mk("uno dos", { language: "es", publishedAt: "2026-10-01T00:00:00Z" });
      const e2 = await mk("tres cuatro", { language: "en", publishedAt: "2026-10-20T00:00:00Z" });
      const e3 = await mk("cinco seis", { language: "es", publishedAt: "2026-10-25T00:00:00Z", kind: "inferred" });
      const ids = async (q: Parameters<LedgerStore["searchEvidence"]>[1]) => (await store.searchEvidence(a, q)).map((r) => r.id);
      expect(await ids({ k: 10 })).toEqual([e3.id, e2.id, e1.id]); // newest first without a vector
      expect(await ids({ k: 10, language: "es" })).toEqual([e3.id, e1.id]);
      expect(await ids({ k: 10, from: "2026-10-15T00:00:00Z", to: "2026-10-22T00:00:00Z" })).toEqual([e2.id]);
      expect(await ids({ k: 10, kinds: ["inferred"] })).toEqual([e3.id]);
      expect(await ids({ k: 2 })).toHaveLength(2);
    });

    it("searchEvidence with a vector orders by cosine and never returns another project's row", async () => {
      const { store, a, b } = await make();
      const sa = await store.addSource(source(a, { text: "near one far one", textHash: `h-${a}-v` }));
      const sb = await store.addSource(source(b, { text: "near one far one", textHash: `h-${b}-v` }));
      const near = await store.addEvidence({ projectId: a, sourceId: sa.id, quote: "near one", kind: "observed", confidence: 1, language: "en" });
      const far = await store.addEvidence({ projectId: a, sourceId: sa.id, quote: "far one", kind: "observed", confidence: 1, language: "en" });
      const other = await store.addEvidence({ projectId: b, sourceId: sb.id, quote: "near one", kind: "observed", confidence: 1, language: "en" });
      await store.setEmbedding(a, near.id, vec(1), FAKE_SPACE);
      await store.setEmbedding(a, far.id, vec(40), FAKE_SPACE);
      await store.setEmbedding(b, other.id, vec(1), FAKE_SPACE);
      const r = await store.searchEvidence(a, { vector: vec(1), space: FAKE_SPACE, k: 5 });
      expect(r.map((x) => x.id)).toEqual([near.id, far.id]);
      expect(r[0].score).toBeGreaterThan(r[1].score!);
      expect((await store.searchEvidence(a, { vector: vec(1), space: FAKE_SPACE, k: 5, language: "de" }))).toEqual([]);
    });

    it("nearestToEvidence excludes the row itself and other projects, and an unembedded id has no neighbours", async () => {
      const { store, a, b } = await make();
      const sa = await store.addSource(source(a, { text: "alpha beta gamma delta", textHash: `h-${a}-n` }));
      const sb = await store.addSource(source(b, { text: "alpha beta gamma delta", textHash: `h-${b}-n` }));
      const e = (p: string, s: string, quote: string) => store.addEvidence({ projectId: p, sourceId: s, quote, kind: "observed", confidence: 1 });
      const x = await e(a, sa.id, "alpha"), y = await e(a, sa.id, "beta"), z = await e(a, sa.id, "gamma"), o = await e(b, sb.id, "alpha");
      await store.setEmbedding(a, x.id, vec(1), FAKE_SPACE);
      await store.setEmbedding(a, y.id, vec(1.001), FAKE_SPACE);
      await store.setEmbedding(b, o.id, vec(1), FAKE_SPACE);
      const n = await store.nearestToEvidence(a, x.id, 5);
      expect(n.map((r) => r.id)).toEqual([y.id]);
      expect(await store.nearestToEvidence(a, z.id, 5)).toEqual([]); // not embedded
      expect(await store.nearestToEvidence(b, x.id, 5)).toEqual([]); // x is not in project b
      expect(await store.nearestToEvidence(a, "ev_zzzzzzzzzzzzzzzzzzzz", 5)).toEqual([]);
    });
  });
}

const rid = () => Math.random().toString(36).slice(2, 10);
contract("memory ledger store", async () => ({ store: memoryLedgerStore(), a: `test-ledger-${rid()}`, b: `test-ledger-${rid()}` }));

const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 2 }) : null;
const created: string[] = [];
describe.skipIf(!pool)("postgres ledger store (needs DATABASE_URL and the migrated schema)", () => {
  contract("pg", async () => {
    const a = `test-ledger-${rid()}`, b = `test-ledger-${rid()}`;
    created.push(a, b);
    return { store: pgLedgerStore(pool!), a, b };
  });
  afterAll(async () => {
    // Only the throwaway ids this file created; children first.
    for (const t of ["claim_evidence", "claims"]) await pool!.query(`DELETE FROM app.${t} WHERE project_id = ANY($1)`, [created]);
    await pool!.query("UPDATE app.evidence SET counter_of = NULL WHERE project_id = ANY($1)", [created]);
    await pool!.query("DELETE FROM app.evidence WHERE project_id = ANY($1)", [created]);
    await pool!.query("DELETE FROM app.ledger_sources WHERE project_id = ANY($1)", [created]);
    await pool!.end();
  });
});
