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
import { bedrockSpace } from "../src/ledger/space";
import { memoryLedgerStore } from "../src/ledger/store";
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

describe("boot check", () => {
  const pool = {} as pg.Pool; // never queried at construction
  const KEYS = { OPENROUTER_API_KEY: "k", GROQ_API_KEY: "k", GOOGLE_GENERATIVE_AI_API_KEY: "k", HF_TOKEN: "k", OLLAMA_API_KEY: "k" };
  const FREE = { MODEL_PROVIDER_MODE: "free", FREE_MODE_ALLOW_TRAINING_PROVIDERS: "true", LOCAL_EMBED_MODEL_DIR: mkdtempSync(join(tmpdir(), "wisentry-embed-none-")), INSIGHTS_ENABLED: "1", ...KEYS };
  const stage = (env: Record<string, string>) => { for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v); return process.env; };

  it("free mode refuses a bad local threshold when the insight wiring is built", () => {
    expect(() => createRealInsightDeps({ pool, env: stage({ ...FREE, LOCAL_EMBED_MIN_SIM: "2" }) })).toThrow(/LOCAL_EMBED_MIN_SIM/);
  });

  it("free mode with valid or unset thresholds boots", () => {
    expect(createRealInsightDeps({ pool, env: stage({ ...FREE }) })).toBeDefined();
  });

  it("bedrock mode does not read the local settings", () => {
    expect(createRealInsightDeps({ pool, env: { INSIGHTS_ENABLED: "1", LOCAL_EMBED_MIN_SIM: "2" } })).toBeDefined();
  });
});
