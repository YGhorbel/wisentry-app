import net from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createPool, DB_LIMITS, poolConfig } from "../src/db";

const open: Array<{ close(): void }> = [];
afterEach(() => { for (const s of open.splice(0)) s.close(); });

/** A server that accepts connections and never answers: what a paused or half-dead database looks like. */
async function silentServer(): Promise<{ port: number }> {
  const sockets: net.Socket[] = [];
  const srv = net.createServer((c) => { sockets.push(c); });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  open.push({ close: () => { sockets.forEach((c) => c.destroy()); srv.close(); } });
  return { port: (srv.address() as net.AddressInfo).port };
}

describe("database limits", () => {
  it("the defaults keep a failed turn near 10 s", () => {
    expect(DB_LIMITS.connectionTimeoutMs + DB_LIMITS.queryTimeoutMs).toBeLessThanOrEqual(10_000);
    expect(poolConfig("postgresql://u:p@h/db")).toMatchObject({ connectionTimeoutMillis: DB_LIMITS.connectionTimeoutMs, query_timeout: DB_LIMITS.queryTimeoutMs, keepAlive: true });
  });
  it("a database that accepts but never answers fails the query at the limit instead of hanging", async () => {
    const { port } = await silentServer();
    const pool = createPool(`postgresql://u:p@127.0.0.1:${port}/db`, { connectionTimeoutMs: 300, queryTimeoutMs: 300 });
    const t0 = Date.now();
    await expect(pool.query("select 1")).rejects.toThrow();
    expect(Date.now() - t0).toBeLessThan(2000);
    await pool.end().catch(() => {});
  });
  it("a refused connection fails fast and the pool object has an error listener", async () => {
    const pool = createPool("postgresql://u:p@127.0.0.1:1/db", { connectionTimeoutMs: 300 });
    expect(pool.listenerCount("error")).toBeGreaterThan(0);
    const t0 = Date.now();
    await expect(pool.query("select 1")).rejects.toThrow();
    expect(Date.now() - t0).toBeLessThan(2000);
    await pool.end();
  });
});
