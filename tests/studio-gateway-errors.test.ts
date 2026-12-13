import { afterEach, describe, expect, it, vi } from "vitest";
import { handleStudio } from "@/server/agents/studio";

// "studio gateway failed: TypeError" in the web log is undici's `TypeError: fetch failed`: the agents server could not be reached
// (container restarting, connection refused, a kept-alive socket the agents side already closed). The gateway retries a GET once on
// that error, and the log names the route by a fixed path id plus the error name and a whitelisted cause code. Never the URL
// (it holds the host and a run id), the error message (undici puts IP:port in it), the token or the session ids.

const config = { baseUrl: "http://10.1.2.3:4111", token: "tok_".padEnd(36, "s"), timeoutMs: 1000 };
const dev = { DEPLOY_ENV: "development" };
const noLimit = { hit: () => true } as never;
const RUN_ID = "3f1c2a90-7b1e-4c55-9d1a-0c2b8e5f6a71";
const sched = { job: "listener", kind: "system", label: "Listener", status: "on", nextRunAt: null };
const runList = { rows: [], month: "2026-11", spendUsd: 0, capUsd: 5 };

/** What undici throws when the server is down: a TypeError whose cause carries the code and the address. */
const fetchFailed = () => {
  const cause = Object.assign(new Error("connect ECONNREFUSED 10.1.2.3:4111"), { code: "ECONNREFUSED", address: "10.1.2.3", port: 4111 });
  return new TypeError("fetch failed", { cause });
};
const call = (segs: string[], fetchFn: unknown, query = "") =>
  handleStudio(new Request(`http://web/api/studio/${segs.join("/")}${query}`, { headers: { "x-forwarded-for": "203.0.113.9" } }), segs, { env: dev, config, fetchFn: fetchFn as typeof fetch, limiter: noLimit });
function captureLogs() {
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  return () => spy.mock.calls.map((c) => c.map(String).join(" ")).join("\n");
}
afterEach(() => vi.restoreAllMocks());

describe("studio gateway, agents server unreachable", () => {
  it("retries a GET once when the connection fails, then answers 200", async () => {
    const fetchFn = vi.fn().mockRejectedValueOnce(fetchFailed()).mockResolvedValueOnce(Response.json({ rows: [sched] }));
    const r = await call(["schedules"], fetchFn);
    expect(r.status).toBe(200);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("answers 503 for runs and 502 for the lists when both tries fail", async () => {
    captureLogs();
    const down = vi.fn(async () => { throw fetchFailed(); });
    expect((await call(["runs"], down)).status).toBe(503);
    expect((await call(["runs", RUN_ID], down)).status).toBe(503);
    expect((await call(["memory"], down)).status).toBe(503);
    expect((await call(["inbox"], down)).status).toBe(502);
    expect(down).toHaveBeenCalledTimes(8);
  });

  it("does not retry other errors: a timeout or a bad body is not a connection failure", async () => {
    captureLogs();
    const timeout = vi.fn(async () => { throw new DOMException("The operation was aborted due to timeout", "TimeoutError"); });
    expect((await call(["schedules"], timeout)).status).toBe(502);
    expect(timeout).toHaveBeenCalledTimes(1);
    const other = vi.fn(async () => { throw new TypeError("Cannot read properties of undefined"); });
    expect((await call(["schedules"], other)).status).toBe(502);
    expect(other).toHaveBeenCalledTimes(1);
  });

  it.each([
    [["runs"], "?since=2026-11-18T06%3A00%3A00.000Z", "runs"],
    [["runs", RUN_ID], "", "runs/detail"],
    [["inbox"], "", "inbox"],
    [["schedules"], "", "schedules"],
    [["page-watches"], "", "page-watches"],
    [["memory"], "", "memory"],
    [["claims"], "", "claims"],
  ])("logs the path id %j, the error name and the cause code, never the URL, address, token or ids", async (segs, query, id) => {
    const logs = captureLogs();
    await call(segs, vi.fn(async () => { throw fetchFailed(); }), query);
    const text = logs();
    expect(text).toContain(`studio gateway failed: ${id} TypeError ECONNREFUSED`);
    for (const leak of ["10.1.2.3", "4111", "http://", config.token, RUN_ID, "2026-11-18", "203.0.113.9", "dev-user", "dev-project", "fetch failed"]) {
      expect(text).not.toContain(leak);
    }
  });

  it("drops a cause code that is not a plain error code", async () => {
    const logs = captureLogs();
    const odd = new TypeError("fetch failed", { cause: { code: "connect 10.1.2.3:4111" } });
    await call(["inbox"], vi.fn(async () => { throw odd; }));
    expect(logs()).toMatch(/^studio gateway failed: inbox TypeError$/m);
    expect(logs()).not.toContain("10.1.2.3");
  });

  it("names the path in the upstream-status and bad-body logs too", async () => {
    const logs = captureLogs();
    await call(["runs", RUN_ID], vi.fn(async () => Response.json({}, { status: 500 })));
    await call(["runs"], vi.fn(async () => Response.json({ ...runList, rows: "nope" })));
    expect(logs()).toContain("studio gateway: upstream runs/detail 500");
    expect(logs()).toContain("studio gateway: upstream body failed validation runs");
    expect(logs()).not.toContain(RUN_ID);
  });
});
