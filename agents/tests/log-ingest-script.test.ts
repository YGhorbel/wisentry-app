import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { main } from "../scripts/log-ingest";
import { memCrawlerStore } from "../src/traffic/logs/store";

const GPT_IP = "20.171.206.5";
const OTHER_IP = "203.0.113.9";
const GPT_UA = "Mozilla/5.0 AppleWebKit/537.36 (compatible; GPTBot/1.1; +https://openai.com/gptbot)";
const line = (ip: string, path = "/pricing?secret=1") => `${ip} - - [17/Nov/2026:10:00:00 +0000] "GET ${path} HTTP/1.1" 200 512 "-" "${GPT_UA}"`;

const dir = mkdtempSync(join(tmpdir(), "log-ingest-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const logFile = join(dir, "access.log");
writeFileSync(logFile, [line(GPT_IP), line(OTHER_IP), "garbage"].join("\n") + "\n");
const rangesFile = join(dir, "gptbot.json");
writeFileSync(rangesFile, JSON.stringify({ prefixes: [{ ipv4Prefix: "20.171.206.0/24" }] }));

function run(argv: string[], env: Record<string, string | undefined> = { DATABASE_URL: "postgresql://x" }) {
  const store = memCrawlerStore();
  const out: string[] = [];
  const err: string[] = [];
  const opened: string[] = [];
  const code = main(argv, env, {
    openStore: (url) => {
      opened.push(url);
      return { store, close: async () => {} };
    },
    out: (s) => out.push(s),
    err: (s) => err.push(s),
  });
  return { code, store, out, err, opened };
}

describe("log-ingest main", () => {
  it("ingests a file, verifies against local ranges and prints counts only", async () => {
    const r = run(["--project", "p1", "--file", logFile, "--ranges", `GPTBot=${rangesFile}`]);
    expect(await r.code).toBe(0);
    const rows = await r.store.list("p1", "2026-11-17", "2026-11-17");
    expect(rows.map((x) => [x.verified, x.claimed])).toEqual([[1, 1]]);
    const text = [...r.out, ...r.err].join("\n");
    expect(text).toContain("rowsWritten");
    for (const bad of [GPT_IP, OTHER_IP, "garbage", "secret", logFile, dir, "access.log"]) expect(text).not.toContain(bad);
  });
  it("exits 2 without DATABASE_URL and opens no store", async () => {
    const r = run(["--project", "p1", "--file", logFile], {});
    expect(await r.code).toBe(2);
    expect(r.opened).toEqual([]);
  });
  it.each([
    [["--file", logFile]],
    [["--project", "p1"]],
    [["--project", "p1", "--file", logFile, "--bogus", "x"]],
    [["--project", "p1", "--file", logFile, "--format", "nginx"]],
    [["--project", "p1", "--file", logFile, "--ranges", "nobotfile"]],
  ])("rejects bad args %j with usage and non-zero", async (argv) => {
    const r = run(argv);
    expect(await r.code).not.toBe(0);
    expect(r.err.join("\n")).toContain("usage");
    expect(r.opened).toEqual([]);
  });
  it("fails without leaking the path when a file is unreadable", async () => {
    const missing = join(dir, "nope-secret.log");
    const r = run(["--project", "p1", "--file", missing]);
    expect(await r.code).toBe(1);
    expect([...r.out, ...r.err].join("\n")).not.toContain("nope-secret");
  });
});
