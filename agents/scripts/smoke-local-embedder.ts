// Opt-in smoke run of the real local embedder: needs a downloaded copy (npm run embedder:download) and no network. Not part of npm test.
// fetch is replaced by a function that throws before the model loads, so any network use fails the run. Synthetic text only.
// Run: npm run smoke:embedder. Prints one JSON line; exits 1 on a missing copy or a failed check.
import { localEmbedder, localModelRoot, localSpace, readLocalManifest } from "../src/ledger/local-embed";

const root = localModelRoot();
if (!readLocalManifest(root)) {
  console.log(JSON.stringify({ ok: false, reason: "no checked local copy; run npm run embedder:download first", root }));
  process.exit(1);
}
let netCalls = 0;
globalThis.fetch = (async () => { netCalls++; throw new Error("network is off for this smoke run"); }) as typeof fetch;

const embed = localEmbedder(root);
const t0 = Date.now();
const docs = await embed(["My order still has not arrived after two weeks.", "Ma commande n'est toujours pas arrivée.", "The app keeps logging me out."], "document");
const tLoad = Date.now() - t0;
const [q] = await embed(["where is my parcel"], "query");
const cos = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i]!, 0);
const dims = [...docs, q!].map((v) => v.length);
const norms = [...docs, q!].map((v) => Math.hypot(...v));
const sims = { delivery_en_fr: cos(docs[0]!, docs[1]!), delivery_vs_login: cos(docs[0]!, docs[2]!), query_delivery: cos(q!, docs[0]!), query_login: cos(q!, docs[2]!) };
const checks = {
  dims: dims.every((d) => d === localSpace().dims),
  normalised: norms.every((n) => Math.abs(n - 1) < 1e-3),
  related_closer: sims.delivery_en_fr > sims.delivery_vs_login && sims.query_delivery > sims.query_login,
  no_network: netCalls === 0,
};
const ok = Object.values(checks).every(Boolean);
console.log(JSON.stringify({ ok, space: localSpace(), checks, sims, ms: { first_call_with_load: tLoad, total: Date.now() - t0 } }));
if (!ok) process.exit(1);
