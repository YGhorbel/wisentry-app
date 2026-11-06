import pg from "pg";

/**
 * Hard limits on every database call, so an unreachable or restarting database fails a turn in about 10 s instead of hanging
 * until the gateway gives up (batch 3c: a paused database held a turn for more than 100 s). A dead idle client is dropped by the
 * pool; keep-alive lets the OS notice a vanished peer sooner.
 */
export const DB_LIMITS = { connectionTimeoutMs: 4_000, queryTimeoutMs: 6_000 } as const;

export function poolConfig(connectionString: string, over: { max?: number; connectionTimeoutMs?: number; queryTimeoutMs?: number } = {}): pg.PoolConfig {
  return {
    connectionString,
    max: over.max ?? 5,
    connectionTimeoutMillis: over.connectionTimeoutMs ?? DB_LIMITS.connectionTimeoutMs,
    query_timeout: over.queryTimeoutMs ?? DB_LIMITS.queryTimeoutMs, // client side: the caller gets its error
    statement_timeout: over.queryTimeoutMs ?? DB_LIMITS.queryTimeoutMs, // server side: the database stops the work too
    keepAlive: true,
    keepAliveInitialDelayMillis: 5_000,
  };
}

/** An idle client dies when the database restarts; without a listener Node treats that as unhandled and the server exits. */
export function createPool(connectionString: string, over: Parameters<typeof poolConfig>[1] = {}): pg.Pool {
  const pool = new pg.Pool(poolConfig(connectionString, over));
  pool.on("error", (e) => console.warn(JSON.stringify({ level: "warn", step: "pool.idle", errClass: e instanceof Error ? e.name : "unknown" })));
  return pool;
}
