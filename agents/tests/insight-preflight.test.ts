import { beforeEach, describe, expect, it, vi } from "vitest";

const created: Array<Record<string, unknown>> = [];
vi.mock("@ai-sdk/amazon-bedrock", () => ({
  createAmazonBedrock: (o: Record<string, unknown>) => { created.push(o); return { embedding: () => ({}) }; },
}));

import { hasAwsCredentials, bedrockEmbedder } from "../src/ledger/embed";
import { assertSemantic, preflight, requireModelKeys } from "../src/insights/preflight";

const BEDROCK = ["bedrock/amazon.nova-lite-v1:0"];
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
  it("refuses a model that is not on Bedrock with one clear line", async () => {
    expect(() => requireModelKeys(["ollama-cloud/gpt-oss:20b"], { AWS_PROFILE: "p" })).toThrow(/^Models run on Amazon Bedrock only/);
    await expect(preflight({ AWS_PROFILE: "p" }, ["google/gemini"])).rejects.toThrow(/Amazon Bedrock only/);
  });
  it("no AWS credentials: a Bedrock model cannot run, said plainly", async () => {
    await expect(preflight({}, BEDROCK)).rejects.toThrow(/AWS credentials are missing/);
  });
  it("credentials that the chain cannot resolve: filter-only, said plainly, no embed call", async () => {
    const make = vi.fn();
    const r = await preflight({ AWS_PROFILE: "gone" }, BEDROCK, make, async () => false);
    expect(r.mode).toBe("filter-only");
    expect(r.note).toMatch(/cannot resolve/);
    expect(make).not.toHaveBeenCalled();
  });
  it("an embedder that fails its probe stops the eval: run is NOT semantic", async () => {
    const make = () => (async () => { throw new Error("denied"); }) as never;
    await expect(preflight({ AWS_PROFILE: "p" }, BEDROCK, make, async () => true)).rejects.toThrow(/^embedder failed, run is NOT semantic/);
  });
  it("a working probe yields the embedder and bedrock mode", async () => {
    const make = () => (async () => [[0.1, 0.2]]) as never;
    expect(await preflight({ AWS_PROFILE: "p" }, BEDROCK, make, async () => true)).toMatchObject({ mode: "bedrock" });
  });
  it("MODEL_PROVIDER_MODE=bedrock set explicitly: the credential check and the probe both run, as by default", async () => {
    const usable = vi.fn(async () => true), probe = vi.fn(async () => [[0.1, 0.2]]);
    const r = await preflight({ MODEL_PROVIDER_MODE: "bedrock", AWS_PROFILE: "p" }, BEDROCK, () => probe as never, usable);
    expect(r).toMatchObject({ mode: "bedrock", note: expect.stringMatching(/probe embed succeeded/) });
    expect(usable).toHaveBeenCalledTimes(1);
    expect(probe).toHaveBeenCalledTimes(1);
  });
  it("assertSemantic stops a run where every themed run lost its embeddings", () => {
    expect(() => assertSemantic([{ counts: { embedFailed: 1 } }, { counts: { embedFailed: 2 } }])).toThrow(/NOT semantic/);
    expect(() => assertSemantic([{ counts: { embedFailed: 1 } }, { counts: {} }])).not.toThrow();
    expect(() => assertSemantic([])).not.toThrow();
  });
});
