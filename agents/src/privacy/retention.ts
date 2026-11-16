/** Traces, logs, metrics, scores and feedback are kept 30 days (decided 2026-11-15, finding 7). Chat history is kept until the project's data is deleted. */
export const OBSERVABILITY_RETENTION = {
  observability: { spans: { maxAge: "30d" }, metrics: { maxAge: "30d" }, logs: { maxAge: "30d" }, scores: { maxAge: "30d" }, feedback: { maxAge: "30d" } },
} as const;

type Prunable = { prune(o?: { maxRows?: number; pauseMs?: number }): Promise<Array<{ domain: string; table: string; deleted: number; done: boolean }>> };

/** One expiry pass: Mastra drops whole day partitions older than the window. Returns counts only. */
export async function sweepExpired(storage: Prunable): Promise<Array<{ table: string; deleted: number; done: boolean }>> {
  const r = await storage.prune({ maxRows: 200_000, pauseMs: 50 });
  return r.map((x) => ({ table: `${x.domain}.${x.table}`, deleted: x.deleted, done: x.done }));
}

/** Runs the sweep every 24 hours, the first one 10 minutes after boot (not during startup). The timers do not keep the process alive. */
export function startSweeper(storage: Prunable, log: (line: string) => void = console.info, everyMs = 24 * 60 * 60 * 1000, firstMs = 10 * 60 * 1000): () => void {
  const run = () => sweepExpired(storage).then((r) => log(JSON.stringify({ event: "privacy_sweep", tables: r })), () => log(JSON.stringify({ event: "privacy_sweep", failed: true })));
  const first = setTimeout(run, firstMs); first.unref();
  const t = setInterval(run, everyMs); t.unref();
  return () => { clearTimeout(first); clearInterval(t); };
}
