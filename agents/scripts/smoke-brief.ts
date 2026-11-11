// Smoke test of briefFromSite against the real Postgres stores (no model calls: the extractor is a fixed fake).
// Usage: DATABASE_URL=... npm run smoke:brief      Prints the project id; add --read <id> to read it back after a restart.
import pg from "pg";
import { readFileSync } from "node:fs";
import { createBriefService, pgBriefStore } from "../src/brief/service";
import { pgPageCache } from "../src/brief/cache";
import { createBriefFromSiteWorkflow } from "../src/brief/workflow";
import { missing } from "../src/brief/schema";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const service = createBriefService(pgBriefStore(pool));
const readIdx = process.argv.indexOf("--read");
if (readIdx > 0) {
  const b = await service.latest(process.argv[readIdx + 1]);
  console.log("latest version:", b?.version ?? "none", "product:", b?.product.value);
  await pool.end();
  process.exit(b ? 0 : 1);
}
const html = readFileSync(new URL("../fixtures/adversarial/benign-prompt-talk.html", import.meta.url), "utf8");
let fetches = 0;
const wf = createBriefFromSiteWorkflow({
  fetchPage: async (u) => (fetches++, { ok: true, finalUrl: u, status: 200, html }),
  cache: pgPageCache(pool), service, now: () => new Date(),
  extract: async () => ({ kind: "ok", extraction: { product: { status: "observed", value: "Acme Pets", quote: "Acme Pets makes healthy dog treats" }, oneLiner: missing(), audience: missing(), problem: missing(), competitors: missing(), keywords: missing(), countries: missing() } }),
  suggest: async () => ({ kind: "ok", suggestions: { targetCommunities: ["r/dogs"], keywords: [], negativeKeywords: [] } }),
});
const project = `smoke-${Date.now()}`;
for (let i = 1; i <= 2; i++) {
  const r = await (await wf.createRun()).start({ inputData: { projectId: project, url: "https://smoke.example/" } });
  const res = r.status === "success" ? (r.result as { brief?: { version: number }; metrics: { cached: boolean } }) : null;
  console.log(`run ${i}: version ${res?.brief?.version ?? r.status}, cached ${res?.metrics.cached}, page fetches so far ${fetches}`);
}
console.log("PROJECT", project);
await pool.end();
