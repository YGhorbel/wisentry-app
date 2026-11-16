import { PostgresStoreVNext } from "@mastra/pg";
import type pg from "pg";
import { OBSERVABILITY_RETENTION } from "../privacy/retention";

/**
 * Tables are created by `npm run db:migrate` only (disableInit), never at request time.
 * Observability is required by PostgresStoreVNext; in dev it shares the database in its own schema.
 * VNext is meant for low-volume use: revisit at the AWS step (01-architecture.md D6).
 */
export function createStorage(databaseUrl: string, opts: { disableInit?: boolean; pool?: pg.Pool } = {}) {
  return new PostgresStoreVNext({
    id: "wisentry-pg",
    ...(opts.pool ? { pool: opts.pool } : { connectionString: databaseUrl }),
    schemaName: "mastra",
    disableInit: opts.disableInit ?? true,
    retention: OBSERVABILITY_RETENTION as never, // finding 7: traces expire after 30 days; sweep with storage.prune()
    observability: { connectionString: databaseUrl, schemaName: "mastra_obs" },
  });
}
