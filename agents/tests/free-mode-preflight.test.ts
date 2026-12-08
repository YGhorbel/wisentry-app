import { afterEach, describe, expect, it, vi } from "vitest";

// Counts every Bedrock client and every embed call. The client is a stub and embedMany never leaves the process: nothing here calls a model.
const seen = vi.hoisted(() => ({ clients: 0, embeds: 0 }));
vi.mock("@ai-sdk/amazon-bedrock", () => ({
  createAmazonBedrock: () => { seen.clients++; return { embedding: () => ({}) }; },
}));
vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  embedMany: async ({ values }: { values: string[] }) => { seen.embeds++; return { embeddings: values.map(() => [0.1, 0.2]) }; },
}));

import { embedderFromEnv, type Embedder } from "../src/ledger/embed";
import { preflight } from "../src/insights/preflight";

const BEDROCK = ["bedrock/amazon.nova-lite-v1:0"];
const FREE_MODEL = ["groq/openai/gpt-oss-20b"];
const AWS = { AWS_PROFILE: "dev", AWS_REGION: "us-east-1" };
const FREE = { MODEL_PROVIDER_MODE: "free" };

afterEach(() => { seen.clients = 0; seen.embeds = 0; });

describe("A5: the eval preflight in free mode never builds a Bedrock embedder or probes", () => {
  it("control, bedrock mode: the counters see the client and the probe, so the free-mode checks below can fail", async () => {
    const r = await preflight({ ...AWS }, BEDROCK, undefined, async () => true);
    expect(r.mode).toBe("bedrock");
    expect(seen).toEqual({ clients: 1, embeds: 1 });
  });

  it("allowed: free mode with no AWS credentials and no Bedrock model passes as filter-only", async () => {
    const make = vi.fn(), usable = vi.fn();
    const r = await preflight({ ...FREE }, [], make, usable);
    expect(r).toEqual({ mode: "filter-only", note: expect.stringMatching(/^AWS credentials not found: filter-only run/) });
    expect(r.embedder).toBeUndefined();
    expect(make).not.toHaveBeenCalled();
    expect(usable).not.toHaveBeenCalled();
    expect(seen).toEqual({ clients: 0, embeds: 0 });
  });

  it("allowed: free mode with AWS credentials the chain cannot resolve passes as filter-only", async () => {
    const make = vi.fn();
    const r = await preflight({ ...FREE, ...AWS }, BEDROCK, make, async () => false);
    expect(r.mode).toBe("filter-only");
    expect(r.note).toMatch(/cannot resolve/);
    expect(make).not.toHaveBeenCalled();
    expect(seen).toEqual({ clients: 0, embeds: 0 });
  });

  it("refused: a free-provider model id stops the eval before credentials are looked at", async () => {
    const make = vi.fn(), usable = vi.fn();
    await expect(preflight({ ...FREE, ...AWS }, FREE_MODEL, make, usable)).rejects.toThrow(/^Models run on Amazon Bedrock only: "groq\/openai\/gpt-oss-20b"/);
    expect(make).not.toHaveBeenCalled();
    expect(usable).not.toHaveBeenCalled();
    expect(seen).toEqual({ clients: 0, embeds: 0 });
  });

  it("refused: a Bedrock model id without AWS credentials", async () => {
    const make = vi.fn(), usable = vi.fn();
    await expect(preflight({ ...FREE }, BEDROCK, make, usable)).rejects.toThrow(/^AWS credentials are missing/);
    expect(make).not.toHaveBeenCalled();
    expect(usable).not.toHaveBeenCalled();
    expect(seen).toEqual({ clients: 0, embeds: 0 });
  });

  it("refused: usable AWS credentials in free mode, with the default embedder, build no client and send no probe", async () => {
    await expect(preflight({ ...FREE, ...AWS }, BEDROCK, undefined, async () => true)).rejects.toThrow(/^MODEL_PROVIDER_MODE=free: no Bedrock embedder/);
    expect(seen).toEqual({ clients: 0, embeds: 0 });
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
    expect(seen).toEqual({ clients: 0, embeds: 0 });
  });
});
