import { describe, expect, it, vi } from "vitest";
import { readLines, parseLine, createLineParser } from "../src/traffic/logs/parse";
import { parseVendorRanges, loadRanges, rangesFromVendorFiles } from "../src/traffic/logs/ranges";
import { countLog } from "../src/traffic/logs/count";
import { memCrawlerStore } from "../src/traffic/logs/store";
import { ingestLog } from "../src/traffic/logs/ingest";

const GPT_IP = "20.171.206.5";
const OTHER_IP = "203.0.113.9";
const GPT_UA = "Mozilla/5.0 AppleWebKit/537.36 (compatible; GPTBot/1.1; +https://openai.com/gptbot)";
const RANGES = { GPTBot: ["20.171.206.0/24", "2a01:4f8::/32"] };

const combined = (ip: string, ua: string, path = "/pricing?x=1", ts = "17/Nov/2026:23:30:00 -0100") =>
  `${ip} - - [${ts}] "GET ${path} HTTP/1.1" 200 512 "-" "${ua}"`;
const CF_HEADER = ["#Version: 1.0", "#Fields: date time x-edge-location sc-bytes c-ip cs-method cs(Host) cs-uri-stem sc-status cs(Referer) cs(User-Agent) cs-uri-query"];
const cf = (ip: string, ua: string, path: string, date = "2026-11-17") =>
  [date, "10:00:00", "IAD89", "512", ip, "GET", "d1.cloudfront.net", path, "200", "-", ua.replace(/ /g, "%20"), "a=b"].join("\t");

async function* chunks(...s: string[]) {
  for (const x of s) yield x;
}

describe("readLines", () => {
  it("splits across chunk boundaries and handles CRLF and a missing final newline", async () => {
    const out: string[] = [];
    for await (const l of readLines(chunks("ab", "c\r\nde", "f\n\ng"))) out.push(l);
    expect(out).toEqual(["abc", "def", "", "g"]);
  });
  it("decodes multibyte characters split across byte chunks", async () => {
    const bytes = new TextEncoder().encode("é\n");
    async function* b() {
      yield bytes.slice(0, 1);
      yield bytes.slice(1);
    }
    const out: string[] = [];
    for await (const l of readLines(b())) out.push(l);
    expect(out).toEqual(["é"]);
  });
});

describe("parseLine", () => {
  it("parses a Combined line, in UTC, without the query string", () => {
    const r = parseLine(combined(GPT_IP, GPT_UA), "combined");
    expect(r).toMatchObject({ ip: GPT_IP, path: "/pricing", userAgent: GPT_UA, day: "2026-11-18" });
  });
  it("parses a Common line and has no user agent", () => {
    const r = parseLine(`${OTHER_IP} - - [17/Nov/2026:10:00:00 +0000] "GET /a HTTP/1.1" 200 5`, "common");
    expect(r).toMatchObject({ path: "/a", day: "2026-11-17" });
    expect(r?.userAgent).toBeUndefined();
  });
  it("returns null for junk, bad dates and bad requests", () => {
    expect(parseLine("garbage", "combined")).toBeNull();
    expect(parseLine(combined(GPT_IP, GPT_UA, "/a", "99/Foo/2026:10:00:00 +0000"), "combined")).toBeNull();
    expect(parseLine(`${OTHER_IP} - - [17/Nov/2026:10:00:00 +0000] "-" 408 0`, "common")).toBeNull();
  });
  it("accepts an escaped quote inside the user agent", () => {
    const r = parseLine(combined(GPT_IP, 'GPTBot \\"x\\"'), "combined");
    expect(r?.userAgent).toContain("GPTBot");
  });
});

describe("createLineParser", () => {
  it("reads CloudFront fields by name from the #Fields header, in any order", () => {
    const p = createLineParser("auto");
    expect(p.parse(CF_HEADER[0])).toBe("skip");
    expect(p.parse(CF_HEADER[1])).toBe("skip");
    expect(p.parse(cf(GPT_IP, GPT_UA, "/docs/a"))).toMatchObject({ ip: GPT_IP, path: "/docs/a", userAgent: GPT_UA, day: "2026-11-17" });
    const q = createLineParser("cloudfront");
    q.parse("#Fields: cs(User-Agent)\tcs-uri-stem\ttime\tdate\tc-ip");
    expect(q.parse(["GPTBot%2F1.1", "/z", "01:02:03", "2026-11-16", GPT_IP].join("\t"))).toMatchObject({ path: "/z", day: "2026-11-16", userAgent: "GPTBot/1.1" });
  });
  it("treats data lines before any #Fields header as malformed", () => {
    expect(createLineParser("cloudfront").parse(cf(GPT_IP, GPT_UA, "/a"))).toBeNull();
  });
  it("auto-detects Combined", () => {
    expect(createLineParser("auto").parse(combined(GPT_IP, GPT_UA))).toMatchObject({ path: "/pricing" });
  });
  it("returns null for a CloudFront row with the wrong number of columns", () => {
    const p = createLineParser("cloudfront");
    p.parse(CF_HEADER[1]);
    expect(p.parse("2026-11-17\t10:00:00\tonly")).toBeNull();
  });
});

describe("vendor ranges", () => {
  const vendor = { creationTime: "x", prefixes: [{ ipv4Prefix: "20.171.206.0/24" }, { ipv6Prefix: "2a01:4f8::/32" }, { junk: 1 }, { ipv4Prefix: 5 }] };
  it("parses the ipv4Prefix and ipv6Prefix shape and ignores junk", () => {
    expect(parseVendorRanges(vendor)).toEqual(["20.171.206.0/24", "2a01:4f8::/32"]);
    expect(parseVendorRanges({})).toEqual([]);
    expect(parseVendorRanges(null)).toEqual([]);
  });
  it("loads ranges through an injected fetcher; one failure leaves that bot claimed-only", async () => {
    const fetchJson = vi.fn(async (url: string) => {
      if (url.includes("gptbot")) return vendor;
      throw new Error("boom");
    });
    const map = await rangesFromVendorFiles(fetchJson);
    expect(map.GPTBot).toEqual(["20.171.206.0/24", "2a01:4f8::/32"]);
    expect(map.ClaudeBot).toBeUndefined();
    const urls = new Set(fetchJson.mock.calls.map((c) => c[0]));
    expect(urls.has("https://openai.com/gptbot.json")).toBe(true);
    expect(fetchJson.mock.calls.length).toBe(urls.size);
  });
  it("loadRanges maps the same file to every bot that uses it", async () => {
    const map = await loadRanges([{ bot: "A", url: "u" }, { bot: "B", url: "u" }], async () => vendor);
    expect(map.A).toEqual(map.B);
  });
});

describe("countLog", () => {
  it("counts verified and claimed per day, path and bot, and drops the IP", async () => {
    const lines = [
      ...CF_HEADER,
      cf(GPT_IP, GPT_UA, "/a"),
      cf(OTHER_IP, GPT_UA, "/a"),
      cf(OTHER_IP, "Mozilla/5.0 Firefox", "/a"),
      "not a log line",
      cf(GPT_IP, GPT_UA, "/b", "2026-11-18"),
    ];
    const res = await countLog(chunks(lines.join("\n")), { format: "auto", ranges: RANGES });
    expect(res.rows).toEqual([
      expect.objectContaining({ day: "2026-11-17", path: "/a", name: "GPTBot", verified: 1, claimed: 1, kind: "crawler" }),
      expect.objectContaining({ day: "2026-11-18", path: "/b", name: "GPTBot", verified: 1, claimed: 0 }),
    ]);
    expect(res.stats).toEqual({ lines: 5, parsed: 4, malformed: 1, aiHits: 3 });
    expect(res.days).toEqual(["2026-11-17", "2026-11-18"]);
  });
  it("is all claimed when no ranges are known for the bot", async () => {
    const res = await countLog(chunks(combined(GPT_IP, GPT_UA)), { format: "combined", ranges: {} });
    expect(res.rows[0]).toMatchObject({ claimed: 1, verified: 0 });
  });
  it("verifies an IPv6 hit", async () => {
    const res = await countLog(chunks(combined("2a01:4f8::1", GPT_UA)), { format: "combined", ranges: RANGES });
    expect(res.rows[0]).toMatchObject({ verified: 1, claimed: 0 });
  });
  it("counts a day with no AI hit as covered", async () => {
    const res = await countLog(chunks(combined(OTHER_IP, "Firefox")), { format: "combined", ranges: RANGES });
    expect(res.rows).toEqual([]);
    expect(res.days).toEqual(["2026-11-18"]);
  });
  it("works over many small chunks", async () => {
    const line = combined(GPT_IP, GPT_UA) + "\n";
    async function* many() {
      for (let i = 0; i < 2000; i++) yield line;
    }
    const res = await countLog(many(), { format: "combined", ranges: RANGES });
    expect(res.rows[0].verified).toBe(2000);
  });
  it("treats an over-long line as malformed", async () => {
    const res = await countLog(chunks("x".repeat(70_000) + "\n" + combined(GPT_IP, GPT_UA)), { format: "combined", ranges: RANGES });
    expect(res.stats.malformed).toBe(1);
    expect(res.rows[0].verified).toBe(1);
  });
});

const dayLines = (day: string, n: number) =>
  chunks(Array.from({ length: n }, () => combined(OTHER_IP, GPT_UA, "/a", `${day.slice(8)}/Nov/2026:12:00:00 +0000`)).join("\n"));

describe("ingestLog", () => {
  it("stores counts only: no IP and no raw line in rows, result or logs", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    const store = memCrawlerStore();
    const secretLine = combined(GPT_IP, GPT_UA, "/secret-page?token=abc123");
    const res = await ingestLog(store, "p1", chunks(secretLine + "\n" + "bad line 198.51.100.77\n"), { format: "auto", ranges: RANGES });
    const stored = JSON.stringify(await store.list("p1", "2000-01-01", "2100-01-01"));
    const all = stored + JSON.stringify(res) + spies.map((s) => JSON.stringify(s.mock.calls)).join("");
    for (const bad of [GPT_IP, "198.51.100.77", "abc123", "token", "Mozilla", "HTTP/1.1", "bad line"]) expect(all).not.toContain(bad);
    expect(stored).toContain("/secret-page");
    spies.forEach((s) => s.mockRestore());
  });
  it("replaces the days an upload covers and keeps other days and other projects", async () => {
    const store = memCrawlerStore();
    const opts = { format: "combined", ranges: {} } as const;
    await ingestLog(store, "p1", dayLines("2026-11-16", 3), opts);
    await ingestLog(store, "p1", dayLines("2026-11-17", 5), opts);
    await ingestLog(store, "p2", dayLines("2026-11-17", 9), opts);
    await ingestLog(store, "p1", dayLines("2026-11-17", 2), opts);
    const rows = await store.list("p1", "2026-11-01", "2026-11-30");
    expect(rows.map((r) => [r.day, r.claimed])).toEqual([["2026-11-16", 3], ["2026-11-17", 2]]);
    expect((await store.list("p2", "2026-11-01", "2026-11-30"))[0].claimed).toBe(9);
  });
  it("rejects an empty project id", async () => {
    await expect(ingestLog(memCrawlerStore(), "", chunks("x"), { format: "auto", ranges: {} })).rejects.toThrow("invalid project id");
  });
  it("writes through the pg store with parameters only, in one transaction", async () => {
    const { pgCrawlerStore } = await import("../src/traffic/logs/store-pg");
    const calls: { sql: string; params?: unknown[] }[] = [];
    const client = { query: vi.fn(async (sql: string, params?: unknown[]) => (calls.push({ sql, params }), { rows: [] })), release: vi.fn() };
    const pool = { connect: async () => client, query: vi.fn(async () => ({ rows: [] })) };
    const store = pgCrawlerStore(pool as never);
    await ingestLog(store, "p1", chunks(combined(GPT_IP, GPT_UA)), { format: "combined", ranges: RANGES });
    expect(calls[0].sql).toBe("BEGIN");
    expect(calls.at(-1)?.sql).toBe("COMMIT");
    expect(calls.some((c) => c.sql.startsWith("DELETE FROM app.ai_crawler_daily"))).toBe(true);
    expect(JSON.stringify(calls)).not.toContain(GPT_IP);
  });
});
