// H18 on Postgres: spend rows written through openProjectBudget carry wf_run_id, and app.run_costs (0035) sums one run through pgRunStore.cost.
// Needs DATABASE_URL and the migrated schema (npm run db:migrate, through 0035); without it, it is skipped. Rows are dated 2001 so no real month is touched.
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { pgRunStore } from "../src/harness/store-pg";
import { openProjectBudget } from "../src/spend/project-budget";
import { pgSpendStore } from "../src/spend/store-pg";

const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 4 }) : null;
const rid = () => Math.random().toString(36).slice(2, 10);
const projects: string[] = [];
const fresh = () => { const p = `pgtest-runcost-${rid()}`; projects.push(p); return p; };
const T0 = new Date("2001-01-01T00:00:00.000Z");
const MODEL = "bedrock/deepseek.v3.2";

describe.skipIf(!pool)("app.run_costs from tagged spend (needs DATABASE_URL and the migrated schema)", () => {
  const deps = () => ({ store: pgSpendStore(pool!), clock: () => T0, caps: { projectUsd: 1000, totalUsd: 1_000_000 }, defaultModelId: MODEL });

  it("sums a run's model and paid events by wf_run_id; an untagged run keeps wf_run_id NULL and is not in the view", async () => {
    const p = fresh(), wf = `wf-${rid()}${rid()}`;
    const run = await openProjectBudget(deps(), { projectId: p, runKind: "listener", runId: `lr_${rid()}:1`, wfRunId: wf, holdUsd: 1 });
    if (!run.ok) throw new Error("refused");
    run.budget.spend("model", { usd: 0.25, inputTokens: 1000, outputTokens: 200 });
    run.budget.spend("paid", { usd: 0.125 });
    await run.close();
    const old = await openProjectBudget(deps(), { projectId: p, runKind: "enrich", runId: `enrich:${rid()}`, holdUsd: 1 });
    if (!old.ok) throw new Error("refused");
    old.budget.spend("paid", { usd: 7 });
    await old.close();

    expect(await pgRunStore(pool!).cost(p, wf)).toEqual({ usd: 0.375, inputTokens: 1000, outputTokens: 200, modelCalls: 1, pages: 0, paidCalls: 1 });
    const rows = (await pool!.query("SELECT run_kind, wf_run_id FROM app.spend_events WHERE project_id = $1 ORDER BY id", [p])).rows;
    expect(rows).toEqual([{ run_kind: "listener", wf_run_id: wf }, { run_kind: "listener", wf_run_id: wf }, { run_kind: "enrich", wf_run_id: null }]);
    expect((await pgSpendStore(pool!).events(p)).map((e) => e.wfRunId)).toEqual([wf, wf, undefined]);
  });

  it("keeps two projects apart under the same run id", async () => {
    const a = fresh(), b = fresh(), wf = `wf-${rid()}`;
    for (const [p, usd] of [[a, 0.5], [b, 2]] as const) {
      const r = await openProjectBudget(deps(), { projectId: p, runKind: "monitor", runId: `mr_${rid()}`, wfRunId: wf, holdUsd: 5 });
      if (!r.ok) throw new Error("refused");
      r.budget.spend("paid", { usd });
      await r.close();
    }
    expect((await pgRunStore(pool!).cost(a, wf))?.usd).toBe(0.5);
    expect((await pgRunStore(pool!).cost(b, wf))?.usd).toBe(2);
  });

  afterAll(async () => {
    await pool!.query("DELETE FROM app.spend_events WHERE project_id = ANY($1)", [projects]);
    await pool!.query("DELETE FROM app.spend_holds WHERE project_id = ANY($1)", [projects]);
    await pool!.end();
  });
});
