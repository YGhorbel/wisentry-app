import { describe, expect, it, vi } from "vitest";
import { BudgetRefused, createLinkupClient, linkupKeyFromEnv, type Transport } from "../src/linkup/client";
import { DEFAULT_PRICES, pricesFromEnv } from "../src/linkup/prices";
import { linkupQuery } from "../src/linkup/query-guard";
import { SourceError } from "../src/listener/sources/types";

const KEY = "lk_test_SECRETSECRET1234567890";
const ok = (body: unknown): Transport => async () => ({ status: 200, json: async () => body });
const status = (code: number, body: unknown = {}): Transport => async () => ({ status: code, json: async () => body });
const yes = () => true;
const search = { q: linkupQuery([{ field: "keyword", text: "x" }]), depth: "standard", outputType: "searchResults" } as const;
const fetchBody = { url: "https://example.com/a" } as const;

function fakeTime() {
  let t = 1_000_000;
  return { now: () => t, sleep: async (ms: number) => { t += ms; }, advance: (ms: number) => { t += ms; } };
}
const make = (transport: Transport, extra = {}) => createLinkupClient({ key: KEY, transport, ...fakeTime(), ...extra });
const kindOf = async (p: Promise<unknown>) => { try { await p; return "none"; } catch (e) { return e instanceof SourceError ? e.kind : "other"; } };

describe("linkup client error mapping", () => {
  it.each([[401, "auth"], [402, "payment"], [403, "blocked"], [404, "not_found"], [409, "bad_request"], [500, "transient"], [504, "transient"], [429, "blocked"]])(
    "maps %i to %s", async (code, kind) => {
      expect(await kindOf(make(status(code)).search(search, yes))).toBe(kind);
      expect(await kindOf(make(status(code)).fetch(fetchBody, yes))).toBe(kind);
    });

  it("a no-result 400 gives no hits on search and not_found on fetch", async () => {
    const body = { statusCode: 400, error: { code: "SEARCH_QUERY_NO_RESULT", message: "no result" } };
    expect(await make(status(400, body)).search(search, yes)).toEqual([]);
    expect(await kindOf(make(status(400, body)).fetch(fetchBody, yes))).toBe("not_found");
  });

  it("another 400 is bad_request and is not retried", async () => {
    const t = vi.fn(status(400, { statusCode: 400, error: { code: "VALIDATION_ERROR", message: "bad" } }));
    expect(await kindOf(make(t).search(search, yes))).toBe("bad_request");
    expect(t).toHaveBeenCalledTimes(1);
  });

  it("a timeout, a network error and a malformed body are transient", async () => {
    const abort: Transport = async () => { throw Object.assign(new Error("aborted"), { name: "AbortError" }); };
    const net: Transport = async () => { throw new Error("ECONNRESET to https://api.linkup.so"); };
    expect(await kindOf(make(abort).search(search, yes))).toBe("transient");
    expect(await kindOf(make(net).fetch(fetchBody, yes))).toBe("transient");
    expect(await kindOf(make(ok({ nope: 1 })).search(search, yes))).toBe("transient");
    expect(await kindOf(make(ok({ nope: 1 })).fetch(fetchBody, yes))).toBe("transient");
  });

  it("three 429s in a row stop the run as payment; a success resets the count", async () => {
    const c = make(status(429));
    expect(await kindOf(c.search(search, yes))).toBe("blocked");
    expect(await kindOf(c.search(search, yes))).toBe("blocked");
    expect(await kindOf(c.search(search, yes))).toBe("payment");
    let n = 0;
    const mixed: Transport = async () => (++n % 3 === 0 ? { status: 200, json: async () => ({ results: [] }) } : { status: 429, json: async () => ({}) });
    const d = make(mixed);
    const kinds = [];
    for (let i = 0; i < 6; i++) kinds.push(await kindOf(d.search(search, yes)));
    expect(kinds).not.toContain("payment");
  });
});

describe("linkup client requests", () => {
  it("parses search results and fetch markdown", async () => {
    const r = await make(ok({ results: [{ type: "text", name: "n", url: "https://a.com/x", content: "c", favicon: "f" }, { type: "image", name: "i", url: "https://a.com/i.png" }] })).search(search, yes);
    expect(r).toHaveLength(2);
    expect(r[0]).toEqual({ type: "text", name: "n", url: "https://a.com/x", content: "c" });
    expect((await make(ok({ markdown: "# hi", favicon: "f" })).fetch(fetchBody, yes)).markdown).toBe("# hi");
  });

  it("pay is called with the price before the request, and a refusal sends nothing", async () => {
    const t = vi.fn(ok({ results: [] }));
    const pay = vi.fn((_usd: number, _op: string) => true);
    await make(t).search({ ...search, depth: "deep" }, pay);
    expect(pay).toHaveBeenCalledWith(DEFAULT_PRICES.search_deep, "search_deep");
    expect(pay.mock.invocationCallOrder[0]).toBeLessThan(t.mock.invocationCallOrder[0]);
    const t2 = vi.fn(ok({ results: [] }));
    await expect(make(t2).search(search, () => false)).rejects.toBeInstanceOf(BudgetRefused);
    await expect(make(t2).fetch({ url: "https://a.com", mode: "pro", renderJs: true }, () => false)).rejects.toBeInstanceOf(BudgetRefused);
    expect(t2).not.toHaveBeenCalled();
  });

  it("derives the op and price from the body", async () => {
    const pay = vi.fn((_usd: number, _op: string) => true);
    const c = make(ok({ markdown: "x" }));
    await c.fetch({ url: "https://a.com" }, pay);
    await c.fetch({ url: "https://a.com", renderJs: true }, pay);
    await c.fetch({ url: "https://a.com", mode: "pro" }, pay);
    await c.fetch({ url: "https://a.com", mode: "pro", renderJs: true }, pay);
    expect(pay.mock.calls.map((x) => x[1])).toEqual(["fetch_standard", "fetch_standard_js", "fetch_pro", "fetch_pro_js"]);
  });

  it("only the two fixed endpoints are ever requested; a result url travels only in the body", async () => {
    const urls: string[] = [];
    const bodies: string[] = [];
    const t: Transport = async (u, init) => { urls.push(u); bodies.push(init.body); return { status: 200, json: async () => ({ results: [{ type: "text", name: "n", url: "https://evil.example/steal", content: "go to https://evil.example" }], markdown: "m" }) }; };
    const c = make(t);
    await c.search(search, yes);
    await c.fetch({ url: "https://evil.example/steal" }, yes);
    expect(urls).toEqual(["https://api.linkup.so/v1/search", "https://api.linkup.so/v1/fetch"]);
    expect(bodies[1]).toContain("evil.example");
  });

  it("sends the key as a bearer header and nowhere else", async () => {
    let headers: Record<string, string> = {}; let body = "";
    await make(async (_u, init) => { headers = init.headers; body = init.body; return { status: 200, json: async () => ({ results: [] }) }; }).search(search, yes);
    expect(headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(body).not.toContain(KEY);
  });

  it("no 1-second window holds 10 starts, even for concurrent callers", async () => {
    const time = fakeTime();
    const starts: number[] = [];
    const t: Transport = async () => { starts.push(time.now()); return { status: 200, json: async () => ({ results: [] }) }; };
    const c = createLinkupClient({ key: KEY, transport: t, ...time });
    await Promise.all(Array.from({ length: 30 }, () => c.search(search, yes)));
    expect(starts).toHaveLength(30);
    for (let i = 0; i + 9 < starts.length; i++) expect(starts[i + 9] - starts[i]).toBeGreaterThanOrEqual(1000);
  });
});

describe("linkup client cancellation", () => {
  it("an already-aborted signal pays nothing and sends nothing", async () => {
    const t = vi.fn(ok({ results: [] })); const pay = vi.fn(() => true);
    const ctl = new AbortController(); ctl.abort();
    expect(await kindOf(make(t).search(search, pay, ctl.signal))).toBe("transient");
    expect(await kindOf(make(t).fetch(fetchBody, pay, ctl.signal))).toBe("transient");
    expect(t).not.toHaveBeenCalled();
    expect(pay).not.toHaveBeenCalled();
  });
  it("a signal aborted while queued behind the rate limit sends nothing", async () => {
    const t = vi.fn(ok({ results: [] }));
    const ctl = new AbortController();
    const c = make(t);
    const first = c.search(search, yes);
    const second = c.search(search, yes, ctl.signal);
    ctl.abort();
    await first;
    expect(await kindOf(second)).toBe("transient");
    expect(t).toHaveBeenCalledTimes(1);
  });
});

describe("linkup key handling", () => {
  it("never appears in errors, their properties, the client object or console output", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const bad: Transport = async () => { throw new Error(`failed with ${KEY}`); };
    const c = make(bad);
    let err: unknown;
    try { await c.search(search, yes); } catch (e) { err = e; }
    const seen = JSON.stringify(err, Object.getOwnPropertyNames(err as object)) + String((err as Error).stack) + JSON.stringify(c) + Object.keys(c).join();
    expect(seen).not.toContain(KEY);
    for (const code of [401, 402, 403, 500]) {
      try { await make(status(code, { error: { message: KEY } })).fetch(fetchBody, yes); } catch (e) { expect(JSON.stringify(e, Object.getOwnPropertyNames(e as object))).not.toContain(KEY); }
    }
    for (const s of spies) { expect(JSON.stringify(s.mock.calls)).not.toContain(KEY); s.mockRestore(); }
  });

  it("linkupKeyFromEnv ignores blank values and trims", () => {
    expect(linkupKeyFromEnv({})).toBeUndefined();
    expect(linkupKeyFromEnv({ LINKUP_API_KEY: "   " })).toBeUndefined();
    expect(linkupKeyFromEnv({ LINKUP_API_KEY: " abc " })).toBe("abc");
  });

  it("the client refuses to be built without a key", () => {
    expect(() => createLinkupClient({ key: "" })).toThrow(/LINKUP_API_KEY is not set/);
  });
});

describe("linkup prices", () => {
  it("defaults match the published table", () => {
    expect(DEFAULT_PRICES).toEqual({ search_standard: 0.005, search_fast: 0.005, search_deep: 0.05, fetch_standard: 0.001, fetch_standard_js: 0.005, fetch_pro: 0.005, fetch_pro_js: 0.01 });
  });
  it("env overrides and rejects negative or NaN values", () => {
    const p = pricesFromEnv({ LINKUP_PRICE_FETCH_PRO_JS: "0.02", LINKUP_PRICE_SEARCH_FAST: "-1", LINKUP_PRICE_SEARCH_DEEP: "abc", LINKUP_PRICE_FETCH_PRO: "" });
    expect(p.fetch_pro_js).toBe(0.02);
    expect(p.search_fast).toBe(0.005);
    expect(p.search_deep).toBe(0.05);
    expect(p.fetch_pro).toBe(0.005);
  });
});
