import type pg from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import fixture from "../fixtures/monitor/vis-cells.json";
import type { DailyCell, Entity } from "../src/visibility/types";
import { addTextPosts, makeWorld } from "./helpers/monitor-fakes";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bedrockSpace } from "../src/ledger/space";
import { localSpace } from "../src/ledger/local-embed";
import { fakeModelRoot } from "./helpers/local-model";

// Wraps the real factory so a test can see whether any Bedrock client was built. Nothing here calls a model.
const built = vi.hoisted(() => ({ n: 0 }));
vi.mock("@ai-sdk/amazon-bedrock", async (importOriginal) => {
  const real = await importOriginal<typeof import("@ai-sdk/amazon-bedrock")>();
  return { ...real, createAmazonBedrock: (...a: Parameters<typeof real.createAmazonBedrock>) => { built.n++; return real.createAmazonBedrock(...a); } };
});

const { bedrockEmbedder, embedderFromEnv, embedStatusOf, fakeEmbedder } = await import("../src/ledger/embed");
const { createRealInsightDeps } = await import("../src/insights/real");
const { createRealMonitorDeps } = await import("../src/monitor/real");
const { createRealListenerDeps } = await import("../src/listener/real");
const { runMonitor } = await import("../src/monitor/run");

const pool = {} as pg.Pool; // never queried at construction
const AWS = { AWS_PROFILE: "dev", AWS_ACCESS_KEY_ID: "x", AWS_SECRET_ACCESS_KEY: "y", AWS_REGION: "us-east-1" };
const KEYS = { OPENROUTER_API_KEY: "k", GROQ_API_KEY: "k", GOOGLE_GENERATIVE_AI_API_KEY: "k", HF_TOKEN: "k", OLLAMA_API_KEY: "k" };
// An empty model root: a model a developer downloaded into .models never changes what these tests see.
const NO_MODEL = mkdtempSync(join(tmpdir(), "wisentry-embed-none-"));
const FREE = { MODEL_PROVIDER_MODE: "free", FREE_MODE_ALLOW_TRAINING_PROVIDERS: "true", LOCAL_EMBED_MODEL_DIR: NO_MODEL, ...KEYS, ...AWS };

afterEach(() => { built.n = 0; vi.unstubAllEnvs(); });
/** The model wiring resolves agent models from process.env, so the free-mode boot is staged there, as the server would see it. */
const stageEnv = (env: Record<string, string>) => { for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v); return process.env; };

describe("A5: free mode builds no Bedrock embedder", () => {
  it("the spy sees a Bedrock client in bedrock mode, so the free-mode checks below can fail", () => {
    const c = embedderFromEnv({ ...AWS });
    expect(c.embedStatus).toBe("on");
    expect(c.embedder).toBeDefined();
    expect(built.n).toBe(1);
  });

  it("with MODEL_PROVIDER_MODE=free and AWS_PROFILE set, there is no embedder and the status says why", () => {
    expect(embedderFromEnv(FREE)).toEqual({ embedStatus: "off_no_local_model", embedSpace: localSpace() });
    expect(built.n).toBe(0);
  });

  it("bedrock mode without credentials is off for another, named reason", () => {
    expect(embedderFromEnv({})).toEqual({ embedStatus: "off_no_credentials", embedSpace: bedrockSpace() });
    expect(built.n).toBe(0);
  });

  it("bedrockEmbedder refuses free mode outright, before any client exists", () => {
    expect(() => bedrockEmbedder(FREE)).toThrow(/MODEL_PROVIDER_MODE=free/);
    expect(built.n).toBe(0);
  });

  it("embedStatusOf reports the embedder that is really there", () => {
    expect(embedStatusOf({ embedder: fakeEmbedder() })).toBe("on");
    expect(embedStatusOf({})).toBe("off");
    expect(embedStatusOf({ embedStatus: "off_free_mode" })).toBe("off_free_mode");
    expect(embedStatusOf({ embedStatus: "on" })).toBe("off"); // a status that claims an embedder nobody passed is not believed
  });

  it("insight, monitor and listener wiring: no embedder, a clear status, no Bedrock client", () => {
    const env = stageEnv({ ...FREE, INSIGHTS_ENABLED: "1", LISTENER_SOURCES: "linkup", LINKUP_API_KEY: "lk_test" });
    const insight = createRealInsightDeps({ pool, env })!;
    expect(insight.embedder).toBeUndefined();
    expect(insight.embedStatus).toBe("off_no_local_model");
    const monitor = createRealMonitorDeps({ pool, insight, projects: {} as never, env })!;
    expect(monitor.embedder).toBeUndefined();
    expect(monitor.embedStatus).toBe("off_no_local_model");
    const listener = createRealListenerDeps({ pool, env })!;
    expect(listener.embedder).toBeUndefined();
    expect(listener.embedStatus).toBe("off_no_local_model");
    expect(built.n).toBe(0);
  });

  it("with a local copy of the model, the same wiring gets the local embedder (768, its own space) and still no Bedrock client", () => {
    const env = stageEnv({ ...FREE, LOCAL_EMBED_MODEL_DIR: fakeModelRoot(), INSIGHTS_ENABLED: "1", LISTENER_SOURCES: "linkup", LINKUP_API_KEY: "lk_test" });
    const insight = createRealInsightDeps({ pool, env })!;
    expect(insight.embedStatus).toBe("on");
    expect(insight.embedder?.space).toEqual(localSpace());
    const monitor = createRealMonitorDeps({ pool, insight, projects: {} as never, env })!;
    expect(monitor.embedder?.space).toEqual(localSpace());
    const listener = createRealListenerDeps({ pool, env })!;
    expect(listener.embedder?.space).toEqual(localSpace());
    expect(built.n).toBe(0); // the weights are not read at boot either: the embedder loads on its first call
  });

  it("bedrock mode keeps its embedders (production config unchanged)", () => {
    const insight = createRealInsightDeps({ pool, env: { ...AWS, INSIGHTS_ENABLED: "1" } })!;
    expect(insight.embedder).toBeDefined();
    expect(insight.embedStatus).toBe("on");
    const listener = createRealListenerDeps({ pool, env: { ...AWS, LISTENER_SOURCES: "linkup", LINKUP_API_KEY: "lk_test" } })!;
    expect(listener.embedder).toBeDefined();
    expect(listener.embedStatus).toBe("on");
  });
});

describe("A5: a free-mode monitor run completes on fakes and says it had no embeddings", () => {
  it("finishes, reports embeddings off_no_local_model, and an exact-match visibility alert still fires", async () => {
    const w = makeWorld({ start: "2026-11-14" }); const p = w.project();
    const deps = { ...w.deps, ...embedderFromEnv(FREE) };
    w.vis.cells = fixture.cells as DailyCell[];
    w.vis.entities = [{ id: "ent_brand", kind: "brand", enabled: true }, { id: "ent_rival", kind: "competitor", enabled: true }] as Entity[];
    await addTextPosts(w.ledger, p, [{ text: "a new post the run would embed", day: "2026-11-14", host: "reddit.com" }]);
    const r1 = await runMonitor(deps, { projectId: p, trigger: "manual" });
    expect(r1).toMatchObject({ status: "done", embeddings: "off_no_local_model" });
    expect(r1.counts).toMatchObject({ embed_skipped_no_embedder: 1, baseline_run: 1 });
    w.setDay("2026-11-21");
    const r2 = await runMonitor(deps, { projectId: p, trigger: "manual" });
    expect(r2).toMatchObject({ status: "done", embeddings: "off_no_local_model" });
    expect((await w.store.listAlerts(p, {})).map((a) => a.rule)).toEqual(["visibility_drop"]);
    expect(built.n).toBe(0);
  });

  it("a duplicate run says so too", async () => {
    const w = makeWorld(); const p = w.project();
    const deps = { ...w.deps, ...embedderFromEnv(FREE) };
    await runMonitor(deps, { projectId: p, trigger: "manual" });
    expect(await runMonitor(deps, { projectId: p, trigger: "manual" })).toMatchObject({ status: "duplicate", embeddings: "off_no_local_model" });
  });
});
