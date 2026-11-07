import { beforeEach, describe, expect, it, vi } from "vitest";

const created: Array<Record<string, unknown>> = [];
vi.mock("@ai-sdk/amazon-bedrock", () => ({
  createAmazonBedrock: (o: Record<string, unknown>) => { created.push(o); return { embedding: () => ({}) }; },
}));

import { hasAwsCredentials, bedrockEmbedder } from "../src/ledger/embed";
import { assertSemantic, preflight, requireModelKeys } from "../src/insights/preflight";

const OLLAMA = ["ollama-cloud/gpt-oss:20b"];
beforeEach(() => { created.length = 0; });

describe("bedrock credentials", () => {
  it("bedrockEmbedder passes the standard provider chain, so profiles and task roles work", () => {
    bedrockEmbedder({ AWS_PROFILE: "dev" });
    expect(typeof created[0].credentialProvider).toBe("function");
    expect(created[0].region).toBe("us-east-1");
  });
  it("a bedrock bearer token is used as is, without the chain", () => {
    bedrockEmbedder({ AWS_BEARER_TOKEN_BEDROCK: "t", AWS_REGION: "eu-west-1" });
    expect(created[0].credentialProvider).toBeUndefined();
    expect(created[0].region).toBe("eu-west-1");
  });
  it("hasAwsCredentials names only sources the chain can resolve", () => {
    expect(hasAwsCredentials({})).toBe(false);
    expect(hasAwsCredentials({ AWS_ACCESS_KEY_ID: "a" })).toBe(false); // a key without its secret is not usable
    expect(hasAwsCredentials({ AWS_ACCESS_KEY_ID: "a", AWS_SECRET_ACCESS_KEY: "s" })).toBe(true);
    expect(hasAwsCredentials({ AWS_PROFILE: "dev" })).toBe(true);
    expect(hasAwsCredentials({ AWS_BEARER_TOKEN_BEDROCK: "t" })).toBe(true);
    expect(hasAwsCredentials({ AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: "/x" })).toBe(true);
    expect(hasAwsCredentials({ AWS_WEB_IDENTITY_TOKEN_FILE: "/f" })).toBe(false); // needs a role too
    expect(hasAwsCredentials({ AWS_PROFILE: "  " })).toBe(false);
  });
});

describe("eval preflight", () => {
  it("fails with one clear line when OLLAMA_API_KEY is missing", async () => {
    expect(() => requireModelKeys(OLLAMA, {})).toThrow(/^OLLAMA_API_KEY is missing/);
    await expect(preflight({}, OLLAMA)).rejects.toThrow(/OLLAMA_API_KEY is missing/);
    expect(() => requireModelKeys(["google/gemini"], {})).not.toThrow();
  });
  it("no AWS credentials: filter-only, said plainly", async () => {
    expect(await preflight({ OLLAMA_API_KEY: "k" }, OLLAMA)).toMatchObject({ mode: "filter-only", note: expect.stringContaining("filter-only") });
  });
  it("credentials that the chain cannot resolve: filter-only, said plainly, no embed call", async () => {
    const make = vi.fn();
    const r = await preflight({ OLLAMA_API_KEY: "k", AWS_PROFILE: "gone" }, OLLAMA, make, async () => false);
    expect(r.mode).toBe("filter-only");
    expect(r.note).toMatch(/cannot resolve/);
    expect(make).not.toHaveBeenCalled();
  });
  it("an embedder that fails its probe stops the eval: run is NOT semantic", async () => {
    const make = () => (async () => { throw new Error("denied"); }) as never;
    await expect(preflight({ OLLAMA_API_KEY: "k", AWS_PROFILE: "p" }, OLLAMA, make, async () => true)).rejects.toThrow(/^embedder failed, run is NOT semantic/);
  });
  it("a working probe yields the embedder and bedrock mode", async () => {
    const make = () => (async () => [[0.1, 0.2]]) as never;
    expect(await preflight({ OLLAMA_API_KEY: "k", AWS_PROFILE: "p" }, OLLAMA, make, async () => true)).toMatchObject({ mode: "bedrock" });
  });
  it("assertSemantic stops a run where every themed run lost its embeddings", () => {
    expect(() => assertSemantic([{ counts: { embedFailed: 1 } }, { counts: { embedFailed: 2 } }])).toThrow(/NOT semantic/);
    expect(() => assertSemantic([{ counts: { embedFailed: 1 } }, { counts: {} }])).not.toThrow();
    expect(() => assertSemantic([])).not.toThrow();
  });
});
