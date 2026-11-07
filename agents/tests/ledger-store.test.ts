import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { EMBED_DIM } from "../src/models";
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
      await expect(store.setEmbedding(a, e1.id, [0.1, 0.2], "m")).rejects.toThrow(/dimension/);
      await store.setEmbedding(a, e1.id, vec(1), "m");
      await store.setEmbedding(a, e2.id, vec(3), "m");
      expect((await store.pendingEmbeddings(1000)).some((p) => p.id === e1.id)).toBe(false);
      const near = await store.nearest(a, vec(1), 2);
      expect(near.map((n) => n.id)).toEqual([e1.id, e2.id]);
      expect(near[0].score).toBeGreaterThan(near[1].score);
      expect(await store.nearest(b, vec(1), 2)).toEqual([]);
    });

    it("still returns k neighbours when another project has many closer vectors", async () => {
      const { store, a, b } = await make();
      const sb = await store.addSource(source(b, { text: Array.from({ length: 80 }, (_, i) => `noise${i}`).join(" ") }));
      for (let i = 0; i < 80; i++) {
        const ev = await store.addEvidence({ projectId: b, sourceId: sb.id, quote: `noise${i}`, kind: "observed", confidence: 1 });
        await store.setEmbedding(b, ev.id, vec(1 + i * 1e-4), "m"); // all nearly identical to the query
      }
      const sa = await store.addSource(source(a, { text: "far one far two" }));
      const f1 = await store.addEvidence({ projectId: a, sourceId: sa.id, quote: "far one", kind: "observed", confidence: 1 });
      const f2 = await store.addEvidence({ projectId: a, sourceId: sa.id, quote: "far two", kind: "observed", confidence: 1 });
      await store.setEmbedding(a, f1.id, vec(40), "m");
      await store.setEmbedding(a, f2.id, vec(50), "m");
      const near = await store.nearest(a, vec(1), 2);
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
