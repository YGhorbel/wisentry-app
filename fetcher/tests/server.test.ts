import { describe, expect, it } from "vitest";
import { createHandler, type RenderResult } from "../src/server";

const token = "t".repeat(32);
const okResult: RenderResult = { ok: true, finalUrl: "https://example.com/", status: 200, html: "<html>x</html>", visibleText: "x" };
const pub = async () => ["93.184.216.34"];
const post = (body: unknown, headers: Record<string, string> = { authorization: `Bearer ${token}` }) =>
  new Request("http://f/render", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });

function setup(render: (u: string) => Promise<RenderResult> = async () => okResult) {
  const calls: string[] = [];
  const handle = createHandler({ token, lookup: pub, maxInFlight: 2, render: async (u) => (calls.push(u), render(u)) });
  return { handle, calls };
}

describe("fetcher server", () => {
  it("health needs no auth", async () => {
    expect((await setup().handle(new Request("http://f/health"))).status).toBe(200);
  });
  it("health turns 503 when the renderer has died", async () => {
    const handle = createHandler({ token, lookup: pub, maxInFlight: 2, render: async () => okResult, healthy: () => false });
    expect((await handle(new Request("http://f/health"))).status).toBe(503);
  });
  it("rejects missing or wrong tokens before doing any work", async () => {
    const { handle, calls } = setup();
    expect((await handle(post({ url: "https://example.com/" }, {}))).status).toBe(401);
    expect((await handle(post({ url: "https://example.com/" }, { authorization: "Bearer nope" }))).status).toBe(401);
    expect((await handle(post({ url: "https://example.com/" }, { authorization: `Bearer ${"x".repeat(32)}` }))).status).toBe(401);
    expect(calls).toEqual([]);
  });
  it("renders a valid public URL", async () => {
    const { handle, calls } = setup();
    const res = await handle(post({ url: "https://example.com/" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, visibleText: "x" });
    expect(calls).toEqual(["https://example.com/"]);
  });
  it("refuses private and malformed URLs without calling the renderer", async () => {
    const { handle, calls } = setup();
    for (const url of ["http://169.254.169.254/", "http://localhost/", "ftp://example.com/", "nope"]) {
      const body = await (await handle(post({ url }))).json();
      expect(body.ok).toBe(false);
    }
    expect(calls).toEqual([]);
  });
  it("validates the body: size, JSON, shape", async () => {
    const { handle } = setup();
    expect((await handle(post("not json"))).status).toBe(400);
    expect((await handle(post({}))).status).toBe(400);
    expect((await handle(post({ url: "https://example.com/" + "a".repeat(3000) }))).status).toBe(400);
    expect((await handle(post({ url: 5 }))).status).toBe(400);
  });
  it("unknown routes and methods", async () => {
    const { handle } = setup();
    expect((await handle(new Request("http://f/other"))).status).toBe(404);
    expect((await handle(new Request("http://f/render", { method: "GET", headers: { authorization: `Bearer ${token}` } }))).status).toBe(405);
  });
  it("a thrown renderer error becomes a typed failure with no detail", async () => {
    const { handle } = setup(async () => { throw new Error("secret page text"); });
    const res = await handle(post({ url: "https://example.com/" }));
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ ok: false, reason: "render_failed" });
    expect(text).not.toContain("secret");
  });
  it("sheds load above the in-flight limit", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { handle } = setup(async () => (await gate, okResult));
    const a = handle(post({ url: "https://example.com/a" }));
    const b = handle(post({ url: "https://example.com/b" }));
    const c = await handle(post({ url: "https://example.com/c" }));
    expect(c.status).toBe(503);
    release();
    expect((await a).status).toBe(200);
    expect((await b).status).toBe(200);
  });
});
