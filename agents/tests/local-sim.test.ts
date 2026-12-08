// The local embedder's two similarity thresholds as named settings. Fakes only: no model is loaded, nothing touches the network.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type pg from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import { minSimFromEnv } from "../src/insights/cluster";
import { createRealInsightDeps } from "../src/insights/real";
import { FAKE_SPACE } from "../src/ledger/embed";
import { LOCAL_SIM_DEFAULTS, isLocalSpace, localSimFromEnv, localSpace } from "../src/ledger/local-embed";
import { newSourceId } from "../src/ledger/schema";
import { bedrockSpace } from "../src/ledger/space";
import { memoryLedgerStore, type LedgerStore } from "../src/ledger/store";
import { assignToThemes, matchSimFromEnv } from "../src/monitor/themes";
import { memoryThemeStore } from "../src/monitor/store";

afterEach(() => { vi.unstubAllEnvs(); });

describe("local embedder thresholds", () => {
  it("default to the current values: matchSim 0.75, minSim 0.6", () => {
    expect(LOCAL_SIM_DEFAULTS).toEqual({ matchSim: 0.75, minSim: 0.6 });
    expect(localSimFromEnv({})).toEqual({ matchSim: 0.75, minSim: 0.6 });
    expect(localSimFromEnv({ LOCAL_EMBED_MATCH_SIM: " ", LOCAL_EMBED_MIN_SIM: "" })).toEqual({ matchSim: 0.75, minSim: 0.6 });
  });

  it("read LOCAL_EMBED_MATCH_SIM and LOCAL_EMBED_MIN_SIM", () => {
    expect(localSimFromEnv({ LOCAL_EMBED_MATCH_SIM: "0.7", LOCAL_EMBED_MIN_SIM: " 0.55 " })).toEqual({ matchSim: 0.7, minSim: 0.55 });
  });

  it("refuse a value that is not a number strictly between 0 and 1, naming the setting", () => {
    for (const bad of ["7", "0", "1", "-0.2", "abc", "0.7x", "NaN"]) {
      expect(() => localSimFromEnv({ LOCAL_EMBED_MATCH_SIM: bad })).toThrow(/LOCAL_EMBED_MATCH_SIM/);
      expect(() => localSimFromEnv({ LOCAL_EMBED_MIN_SIM: bad })).toThrow(/LOCAL_EMBED_MIN_SIM/);
    }
  });

  it("isLocalSpace knows the local embedder's space only", () => {
    expect(isLocalSpace(localSpace())).toBe(true);
    expect(isLocalSpace(bedrockSpace({}))).toBe(false);
    expect(isLocalSpace(FAKE_SPACE)).toBe(false);
    expect(isLocalSpace(undefined)).toBe(false);
  });
});

describe("the readers pick the setting of the run's space", () => {
  const env = { MONITOR_THEME_MATCH_SIM: "0.8", INSIGHT_CLUSTER_MIN_SIM: "0.65", LOCAL_EMBED_MATCH_SIM: "0.7", LOCAL_EMBED_MIN_SIM: "0.5" };

  it("matchSimFromEnv: the local setting in the local space, the monitor setting otherwise", () => {
    expect(matchSimFromEnv(env, localSpace())).toBe(0.7);
    expect(matchSimFromEnv({}, localSpace())).toBe(0.75);
    expect(matchSimFromEnv(env, bedrockSpace({}))).toBe(0.8);
    expect(matchSimFromEnv(env)).toBe(0.8);
  });

  it("minSimFromEnv: the local setting in the local space, the insight setting otherwise", () => {
    expect(minSimFromEnv(env, localSpace())).toBe(0.5);
    expect(minSimFromEnv({}, localSpace())).toBe(0.6);
    expect(minSimFromEnv(env, bedrockSpace({}))).toBe(0.65);
    expect(minSimFromEnv(env)).toBe(0.65);
  });

  it("assignToThemes reads the local setting when the run is in the local space", async () => {
    vi.stubEnv("LOCAL_EMBED_MATCH_SIM", "abc");
    const deps = { ledger: memoryLedgerStore(), themes: memoryThemeStore() };
    await expect(assignToThemes({ ...deps, space: localSpace() }, "test-sim-p", [])).rejects.toThrow(/LOCAL_EMBED_MATCH_SIM/);
    await expect(assignToThemes({ ...deps, space: FAKE_SPACE }, "test-sim-p", [])).resolves.toMatchObject({ assigned: 0 });
  });
});

describe("assignToThemes: an explicit threshold wins over the local env setting", () => {
  /** A unit vector sum in the local space: e.g. axes [0, 1] gives cosine 0.707 with axis 0 and 0.5 with [0, 2]. */
  const vecOf = (axes: number[]): number[] => { const v = new Array<number>(localSpace().dims).fill(0); for (const a of axes) v[a] = 1; return v; };
  async function addItem(ledger: LedgerStore, p: string, i: number, axes: number[]): Promise<string> {
    const text = `item ${p} ${i}`;
    const s = await ledger.addSource({ id: newSourceId(), projectId: p, url: `https://forum.example/t/${i}`, sourceType: "fixture", fetchedAt: "2026-11-30T00:00:00Z",
      publishedAt: "2026-11-01T10:00:00Z", language: "en", text, textHash: `h-${p}-${i}`, threadKey: `${p}-t${i}` });
    const e = await ledger.addEvidence({ projectId: p, sourceId: s.id, quote: text, kind: "observed", confidence: 0.8, language: "en", publishedAt: "2026-11-01T10:00:00Z" });
    await ledger.setEmbedding(p, e.id, vecOf(axes), localSpace());
    return e.id;
  }

  it("a bad LOCAL_EMBED_MATCH_SIM with opts.matchSim does not throw and the override decides the join", async () => {
    vi.stubEnv("LOCAL_EMBED_MATCH_SIM", "abc");
    const p = "test-sim-match";
    const deps = { ledger: memoryLedgerStore(), themes: memoryThemeStore(), space: localSpace() };
    const a = await addItem(deps.ledger, p, 1, [0]);
    await deps.themes.createTheme({ projectId: p, centroid: vecOf([0]), space: localSpace() }, [{ evidenceId: a, day: "2026-11-01", sourceKey: "forum.example", sim: 1 }]);
    const b = await addItem(deps.ledger, p, 2, [0, 1]); // cosine 0.707 with the centre: below the 0.75 default, above the override
    await expect(assignToThemes(deps, p, [b], { matchSim: 0.5 })).resolves.toMatchObject({ extended: 1, assigned: 1 });
  });

  it("a bad LOCAL_EMBED_MIN_SIM with opts.clusterMinSim does not throw and the override decides the cluster", async () => {
    vi.stubEnv("LOCAL_EMBED_MIN_SIM", "abc");
    const p = "test-sim-min";
    const deps = { ledger: memoryLedgerStore(), themes: memoryThemeStore(), space: localSpace() };
    const ids = [await addItem(deps.ledger, p, 1, [0, 1]), await addItem(deps.ledger, p, 2, [0, 2]), await addItem(deps.ledger, p, 3, [0, 3])]; // pairwise cosine 0.5
    await expect(assignToThemes(deps, p, ids, { clusterMinSim: 0.4 })).resolves.toMatchObject({ created: 1, assigned: 3 });
  });

  it("without an override a bad env value still throws", async () => {
    const deps = { ledger: memoryLedgerStore(), themes: memoryThemeStore(), space: localSpace() };
    vi.stubEnv("LOCAL_EMBED_MIN_SIM", "abc");
    await expect(assignToThemes(deps, "test-sim-p", [], { matchSim: 0.5 })).rejects.toThrow(/LOCAL_EMBED_MIN_SIM/);
    vi.unstubAllEnvs();
    vi.stubEnv("LOCAL_EMBED_MATCH_SIM", "abc");
    await expect(assignToThemes(deps, "test-sim-p", [], { clusterMinSim: 0.4 })).rejects.toThrow(/LOCAL_EMBED_MATCH_SIM/);
  });
});

describe("boot check", () => {
  const pool = {} as pg.Pool; // never queried at construction
  const KEYS = { OPENROUTER_API_KEY: "k", GROQ_API_KEY: "k", GOOGLE_GENERATIVE_AI_API_KEY: "k", HF_TOKEN: "k", OLLAMA_API_KEY: "k" };
  const FREE = { MODEL_PROVIDER_MODE: "free", FREE_MODE_ALLOW_TRAINING_PROVIDERS: "true", LOCAL_EMBED_MODEL_DIR: mkdtempSync(join(tmpdir(), "wisentry-embed-none-")), INSIGHTS_ENABLED: "1", ...KEYS };
  const stage = (env: Record<string, string>) => { for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v); return process.env; };

  it("free mode refuses a bad local threshold when the insight wiring is built", () => {
    expect(() => createRealInsightDeps({ pool, env: stage({ ...FREE, LOCAL_EMBED_MIN_SIM: "2" }) })).toThrow(/LOCAL_EMBED_MIN_SIM/);
  });

  it("free mode refuses a bad LOCAL_EMBED_MATCH_SIM when the insight wiring is built", () => {
    for (const bad of ["1.5", "abc"]) {
      vi.unstubAllEnvs();
      expect(() => createRealInsightDeps({ pool, env: stage({ ...FREE, LOCAL_EMBED_MATCH_SIM: bad }) })).toThrow(/LOCAL_EMBED_MATCH_SIM/);
    }
  });

  it("free mode with valid or unset thresholds boots", () => {
    expect(createRealInsightDeps({ pool, env: stage({ ...FREE }) })).toBeDefined();
  });

  it("bedrock mode does not read the local settings", () => {
    expect(createRealInsightDeps({ pool, env: { INSIGHTS_ENABLED: "1", LOCAL_EMBED_MIN_SIM: "2" } })).toBeDefined();
  });
});
