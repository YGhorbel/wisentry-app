import { afterEach, describe, expect, it, vi } from "vitest";

// Counts every Bedrock client, every embed call and every AWS credential chain built. The client and the chain are stubs and embedMany
// never leaves the process: nothing here calls a model or AWS.
const seen = vi.hoisted(() => ({ clients: 0, embeds: 0, chains: 0 }));
vi.mock("@ai-sdk/amazon-bedrock", () => ({
  createAmazonBedrock: () => { seen.clients++; return { embedding: () => ({}) }; },
}));
vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  embedMany: async ({ values }: { values: string[] }) => { seen.embeds++; return { embeddings: values.map(() => [0.1, 0.2]) }; },
}));
vi.mock("@aws-sdk/credential-providers", () => ({
  fromNodeProviderChain: () => { seen.chains++; return async () => ({ accessKeyId: "stub", secretAccessKey: "stub" }); },
}));

import { embedderFromEnv, type Embedder } from "../src/ledger/embed";
import { preflight, requireModelKeys } from "../src/insights/preflight";

const BEDROCK = ["bedrock/amazon.nova-lite-v1:0"];
const FREE_MODEL = ["groq/openai/gpt-oss-20b"];
const AWS = { AWS_PROFILE: "dev", AWS_REGION: "us-east-1" };
const FREE = { MODEL_PROVIDER_MODE: "free" };
const NONE = { clients: 0, embeds: 0, chains: 0 };

afterEach(() => { seen.clients = 0; seen.embeds = 0; seen.chains = 0; });

describe("A5 + #205: the eval preflight in free mode runs free models filter-only and refuses Bedrock, before any credential lookup, client or probe", () => {
  const FREE_NOTE = /^MODEL_PROVIDER_MODE=free: filter-only run/;

  it("control, bedrock mode: the counters see the check, the chain, the client and the probe, so the free-mode checks below can fail", async () => {
    const usable = vi.fn(async () => true);
    const r = await preflight({ ...AWS }, BEDROCK, undefined, usable);
    expect(r.mode).toBe("bedrock");
    expect(usable).toHaveBeenCalledTimes(1);
    expect(seen).toEqual({ clients: 1, embeds: 1, chains: 1 });
  });

  it("control, bedrock mode with the default credential check: the chain is resolved", async () => {
    const r = await preflight({ ...AWS }, BEDROCK);
    expect(r.mode).toBe("bedrock");
    expect(seen.chains).toBe(2); // one for the credential check, one for the client
  });

  it("free mode, working AWS credentials injected: filter-only on free models, and the credential check is never called", async () => {
    const make = vi.fn(), usable = vi.fn(async () => true);
    const r = await preflight({ ...FREE, ...AWS }, FREE_MODEL, make, usable);
    expect(r).toEqual({ mode: "filter-only", note: expect.stringMatching(FREE_NOTE) });
    expect(r.embedder).toBeUndefined();
    expect(usable).not.toHaveBeenCalled();
    expect(make).not.toHaveBeenCalled();
    expect(seen).toEqual(NONE);
  });

  it("free mode, default check and default embedder with AWS credentials set: filter-only, no chain, no client, no probe", async () => {
    const r = await preflight({ ...FREE, ...AWS }, FREE_MODEL);
    expect(r).toEqual({ mode: "filter-only", note: expect.stringMatching(FREE_NOTE) });
    expect(seen).toEqual(NONE);
  });

  it("free mode, AWS credentials the chain cannot resolve: the same filter-only result, and the check is never called", async () => {
    const make = vi.fn(), usable = vi.fn(async () => false);
    const r = await preflight({ ...FREE, ...AWS }, FREE_MODEL, make, usable);
    expect(r).toEqual({ mode: "filter-only", note: expect.stringMatching(FREE_NOTE) });
    expect(usable).not.toHaveBeenCalled();
    expect(make).not.toHaveBeenCalled();
    expect(seen).toEqual(NONE);
  });

  it("free mode, no AWS credentials, with or without a free model id: the same filter-only result", async () => {
    for (const models of [[], FREE_MODEL, [...FREE_MODEL, "openrouter/recursive/flint-v1.0:free"]]) {
      const make = vi.fn(), usable = vi.fn();
      const r = await preflight({ ...FREE }, models, make, usable);
      expect(r).toEqual({ mode: "filter-only", note: expect.stringMatching(FREE_NOTE) });
      expect(make).not.toHaveBeenCalled();
      expect(usable).not.toHaveBeenCalled();
    }
    expect(seen).toEqual(NONE);
  });

  it("refused: a Bedrock model id stops a free-mode eval before credentials are looked at, alone or mixed with free ids", async () => {
    const make = vi.fn(), usable = vi.fn(async () => true);
    await expect(preflight({ ...FREE, ...AWS }, BEDROCK, make, usable)).rejects.toThrow(/^MODEL_PROVIDER_MODE=free: eval refuses Bedrock model "bedrock\/amazon\.nova-lite-v1:0"/);
    await expect(preflight({ ...FREE }, [...FREE_MODEL, ...BEDROCK], make, usable)).rejects.toThrow(/refuses Bedrock model/);
    expect(make).not.toHaveBeenCalled();
    expect(usable).not.toHaveBeenCalled();
    expect(seen).toEqual(NONE);
  });

  it("refused: a paid or unlisted id is not a free model, so a free-mode eval will not run on it", async () => {
    for (const id of ["openrouter/anthropic/claude-x", "huggingface/moonshotai/Kimi-K2", "moonshotai.kimi-k2.5"]) {
      await expect(preflight({ ...FREE }, [id])).rejects.toThrow(/^MODEL_PROVIDER_MODE=free: eval needs free models/);
    }
    expect(seen).toEqual(NONE);
  });

  it("requireModelKeys in free mode: free ids pass with no AWS credentials, Bedrock ids are refused", () => {
    expect(() => requireModelKeys(FREE_MODEL, { ...FREE })).not.toThrow();
    expect(() => requireModelKeys(BEDROCK, { ...FREE, ...AWS })).toThrow(/refuses Bedrock model/);
    expect(seen).toEqual(NONE);
  });
});

describe("A5: embedderFromEnv decides free mode before its injected checks run", () => {
  const fake: Embedder = vi.fn(async (texts: string[]) => texts.map(() => [0.1]));

  it("free mode: neither the credentials check nor the factory is called, even with AWS credentials set", () => {
    const credentials = vi.fn(() => true), make = vi.fn(() => fake);
    expect(embedderFromEnv({ ...FREE, ...AWS }, { credentials, make })).toEqual({ embedStatus: "off_free_mode" });
    expect(credentials).not.toHaveBeenCalled();
    expect(make).not.toHaveBeenCalled();
  });

  it("bedrock mode, credentials check says no: off_no_credentials and the factory is not called", () => {
    const env = { ...AWS };
    const credentials = vi.fn(() => false), make = vi.fn(() => fake);
    expect(embedderFromEnv(env, { credentials, make })).toEqual({ embedStatus: "off_no_credentials" });
    expect(credentials).toHaveBeenCalledWith(env);
    expect(make).not.toHaveBeenCalled();
  });

  it("bedrock mode, credentials check says yes: the factory's embedder is used, and wiring sends no embed", () => {
    const env = { ...AWS };
    const make = vi.fn(() => fake);
    const c = embedderFromEnv(env, { credentials: () => true, make });
    expect(c).toEqual({ embedder: fake, embedStatus: "on" });
    expect(make).toHaveBeenCalledTimes(1);
    expect(make).toHaveBeenCalledWith(env);
    expect(fake).not.toHaveBeenCalled();
    expect(seen).toEqual(NONE);
  });
});
