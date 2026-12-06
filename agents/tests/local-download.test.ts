// The one-time download of the local embedder's files. A fake fetch with small fake files and their own pins: nothing touches the network.
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { downloadLocalModel, fileUrl } from "../src/ledger/local-download";
import { ARCTIC, LocalManifestSchema, MANIFEST_FILE, localModelDir } from "../src/ledger/local-embed";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const BODY: Record<string, string> = { "config.json": "{\"model_type\":\"gte\"}", "onnx/model_int8.onnx": "weights-bytes" };
const PINS = { "config.json": undefined, "onnx/model_int8.onnx": { bytes: 13, sha256: sha("weights-bytes") } };

function fakeFetch(body: Record<string, string> = BODY, status = 200) {
  const seen: { url: string; auth: string | null }[] = [];
  const f = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    seen.push({ url: u, auth: new Headers(init?.headers).get("authorization") });
    const name = Object.keys(body).find((n) => u.endsWith(`/${n}`));
    if (!name || status !== 200) return new Response("nope", { status: name ? status : 404 });
    return new Response(body[name]);
  }) as typeof fetch;
  return Object.assign(f, { seen });
}
const root = () => mkdtempSync(join(tmpdir(), "wisentry-dl-"));

describe("local model download", () => {
  it("fetches each file from the pinned revision, never a branch", () => {
    expect(fileUrl("onnx/model_int8.onnx")).toBe(`https://huggingface.co/${ARCTIC.repo}/resolve/${ARCTIC.revision}/onnx/model_int8.onnx`);
  });

  it("writes every file and a manifest with sizes and hashes; the token goes in a header only when set", async () => {
    const r = root(); const f = fakeFetch();
    const m = await downloadLocalModel(r, { fetch: f, files: PINS, now: () => new Date("2026-11-19T10:00:00Z") });
    const dir = localModelDir(r);
    expect(readFileSync(join(dir, "onnx/model_int8.onnx"), "utf8")).toBe("weights-bytes");
    expect(m.files).toEqual({ "config.json": { bytes: BODY["config.json"]!.length, sha256: sha(BODY["config.json"]!) }, "onnx/model_int8.onnx": PINS["onnx/model_int8.onnx"] });
    expect(LocalManifestSchema.parse(JSON.parse(readFileSync(join(dir, MANIFEST_FILE), "utf8")))).toEqual(m);
    expect(f.seen.map((s) => s.auth)).toEqual([null, null]);
    const g = fakeFetch();
    await downloadLocalModel(root(), { fetch: g, files: PINS, token: "hf_readonly" });
    expect(g.seen.map((s) => s.auth)).toEqual(["Bearer hf_readonly", "Bearer hf_readonly"]);
  });

  it("refuses a file whose hash or size differs from the pin, keeps nothing of it, and writes no manifest", async () => {
    const r = root();
    const err = await downloadLocalModel(r, { fetch: fakeFetch({ ...BODY, "onnx/model_int8.onnx": "tampered-byte" }), files: PINS }).catch((e: Error) => e);
    expect((err as Error).message).toMatch(/onnx\/model_int8\.onnx does not match its pin/);
    const dir = localModelDir(r);
    expect(existsSync(join(dir, MANIFEST_FILE))).toBe(false);
    expect(existsSync(join(dir, "onnx/model_int8.onnx"))).toBe(false);
    expect(readdirSync(join(dir, "onnx"))).toEqual([]); // no partial file left behind
  });

  it("an HTTP failure names the file and status, never the token", async () => {
    const err = await downloadLocalModel(root(), { fetch: fakeFetch(BODY, 401), files: PINS, token: "hf_secret" }).catch((e: Error) => e);
    expect((err as Error).message).toBe("download of config.json failed (HTTP 401)");
    expect((err as Error).message).not.toContain("hf_secret");
  });

  it("refuses a token that is not a plain token", async () => {
    await expect(downloadLocalModel(root(), { fetch: fakeFetch(), files: PINS, token: "a b\nc" })).rejects.toThrow(/HF_TOKEN/);
  });

  it("does nothing when a checked copy is already there", async () => {
    const r = root();
    await downloadLocalModel(r, { fetch: fakeFetch(), files: PINS });
    const f = fakeFetch();
    const again = await downloadLocalModel(r, { fetch: f, files: PINS });
    expect(f.seen).toEqual([]);
    expect(again.files["onnx/model_int8.onnx"]).toEqual(PINS["onnx/model_int8.onnx"]);
  });
});
