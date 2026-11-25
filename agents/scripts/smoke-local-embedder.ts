// Opt-in smoke run of the real local embedder chosen by LOCAL_EMBED_MODEL (default arctic): needs a downloaded copy (npm run embedder:download)
// and no network. Not part of npm test. fetch is replaced by a function that throws before the model loads, so any network use fails the run.
// Synthetic text only. SMOKE_REFERENCE_FILE (optional) names a JSON file { space, text, purpose, vector } made by a reference implementation:
// the same text must give a vector of the same space with cosine at least 0.99 to it.
// Run: npm run smoke:embedder. Prints one JSON line; exits 1 on a missing copy or a failed check.
import { readFileSync } from "node:fs";
import { z } from "zod";
import { localEmbedSpec, localEmbedder, localModelRoot, localSpace, readLocalManifest } from "../src/ledger/local-embed";
import { EmbedSpaceSchema, sameSpace } from "../src/ledger/space";

const ReferenceSchema = z.object({
  space: EmbedSpaceSchema,
  text: z.string().min(1).max(2000),
  purpose: z.enum(["document", "query"]),
  vector: z.array(z.number().finite()).min(1).max(4096),
}).strict();

const spec = localEmbedSpec();
const space = localSpace(spec);
const root = localModelRoot();
if (!readLocalManifest(root, spec.files, spec)) {
  console.log(JSON.stringify({ ok: false, model: spec.key, reason: "no checked local copy; run npm run embedder:download first", root }));
  process.exit(1);
}
const refPath = process.env.SMOKE_REFERENCE_FILE?.trim();
const ref = refPath ? ReferenceSchema.parse(JSON.parse(readFileSync(refPath, "utf8"))) : undefined;
let netCalls = 0;
globalThis.fetch = (async () => { netCalls++; throw new Error("network is off for this smoke run"); }) as typeof fetch;

const embed = localEmbedder(root, { spec });
const t0 = Date.now();
const docs = await embed(["My order still has not arrived after two weeks.", "Ma commande n'est toujours pas arrivée.", "The app keeps logging me out."], "document");
const tLoad = Date.now() - t0;
const [q] = await embed(["where is my parcel"], "query");
const cos = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i]!, 0);
const dims = [...docs, q!].map((v) => v.length);
const norms = [...docs, q!].map((v) => Math.hypot(...v));
const sims = { delivery_en_fr: cos(docs[0]!, docs[1]!), delivery_vs_login: cos(docs[0]!, docs[2]!), query_delivery: cos(q!, docs[0]!), query_login: cos(q!, docs[2]!) };
let reference: { same_space: boolean; cosine?: number } | undefined;
if (ref) {
  const same = sameSpace(ref.space, space) && ref.vector.length === space.dims;
  reference = same ? { same_space: true, cosine: cos((await embed([ref.text], ref.purpose))[0]!, ref.vector) / (Math.hypot(...ref.vector) || 1) } : { same_space: false };
}
const checks = {
  dims: dims.every((d) => d === space.dims),
  normalised: norms.every((n) => Math.abs(n - 1) < 1e-3),
  related_closer: sims.delivery_en_fr > sims.delivery_vs_login && sims.query_delivery > sims.query_login,
  no_network: netCalls === 0,
  ...(reference ? { reference: reference.same_space && (reference.cosine ?? 0) >= 0.99 } : {}),
};
const ok = Object.values(checks).every(Boolean);
console.log(JSON.stringify({ ok, model: spec.key, space, checks, sims, reference, ms: { first_call_with_load: tLoad, total: Date.now() - t0 } }));
if (!ok) process.exit(1);
