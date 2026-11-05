import { describe, expect, it } from "vitest";
import { createRenderClient } from "../src/brief/render-client";

const cfg = { baseUrl: "http://fetcher:4200", token: "t".repeat(32), timeoutMs: 500 };
const ok = { ok: true, finalUrl: "https://example.com/", status: 200, html: "<html></html>", visibleText: "hello" };

describe("render client", () => {
  it("posts the url with the bearer token and returns the parsed result", async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const render = createRenderClient(cfg, (async (url: string, init: RequestInit) => ((seen = { url, init }), new Response(JSON.stringify(ok)))) as never);
    expect(await render("https://example.com/")).toEqual(ok);
    expect(seen!.url).toBe("http://fetcher:4200/render");
    expect(new Headers(seen!.init.headers).get("authorization")).toBe(`Bearer ${cfg.token}`);
    expect(JSON.parse(seen!.init.body as string)).toEqual({ url: "https://example.com/" });
  });
  it("passes typed failures through", async () => {
    const render = createRenderClient(cfg, (async () => new Response(JSON.stringify({ ok: false, reason: "robots_disallowed" }))) as never);
    expect(await render("https://example.com/")).toEqual({ ok: false, reason: "robots_disallowed" });
  });
  it("never throws: bad status, bad JSON, wrong shape, network error, timeout", async () => {
    const cases: Array<() => Promise<Response>> = [
      async () => new Response("boom", { status: 500 }),
      async () => new Response("not json"),
      async () => new Response(JSON.stringify({ ok: true, finalUrl: 5 })),
      async () => { throw new Error("ECONNREFUSED secret"); },
    ];
    for (const c of cases) expect(await createRenderClient(cfg, c as never)("https://example.com/")).toEqual({ ok: false, reason: "render_failed" });
    const hang = ((_u: string, init: RequestInit) => new Promise((_r, rej) => init.signal?.addEventListener("abort", () => rej(new DOMException("a", "AbortError"))))) as never;
    expect(await createRenderClient({ ...cfg, timeoutMs: 50 }, hang)("https://example.com/")).toEqual({ ok: false, reason: "timeout" });
  });
  it("maps a busy fetcher (503) to busy", async () => {
    const render = createRenderClient(cfg, (async () => new Response(JSON.stringify({ ok: false, reason: "busy" }), { status: 503 })) as never);
    expect(await render("https://example.com/")).toEqual({ ok: false, reason: "busy" });
  });
});
