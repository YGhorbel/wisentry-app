import "server-only";
import { RDSDataClient } from "@aws-sdk/client-rds-data";
import { and, count, eq, gt, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/aws-data-api/pg";
import type { WaitlistConfig } from "@/server/config";
import { waitlistAttempts, waitlistSignups } from "./schema";
import type { WaitlistStore } from "./types";

/** Aurora Serverless store over the RDS Data API (HTTPS + IAM; no connection pool, no DB password in the app). */
export function createDataApiStore(cfg: WaitlistConfig["db"], region: string, client?: RDSDataClient): WaitlistStore {
  const db = drizzle({
    client: client ?? new RDSDataClient({ region }),
    database: cfg.database,
    resourceArn: cfg.resourceArn,
    secretArn: cfg.secretArn,
  });

  return {
    async countRecentAttempts(ipHash, since) {
      const [r] = await db
        .select({ n: count() })
        .from(waitlistAttempts)
        .where(and(eq(waitlistAttempts.ipHash, ipHash), gt(waitlistAttempts.createdAt, since)));
      return Number(r?.n ?? 0);
    },
    async recordAttempt(ipHash, at) {
      await db.insert(waitlistAttempts).values({ ipHash, createdAt: at });
    },
    async upsertSignup(row) {
      const { email: _email, ...rest } = row;
      void _email;
      const [r] = await db
        .insert(waitlistSignups)
        .values(row)
        .onConflictDoUpdate({ target: waitlistSignups.email, set: { ...rest, updatedAt: sql`now()` } })
        .returning({
          id: waitlistSignups.id,
          // xmax is 0 only for a freshly inserted row, so this tells insert from update.
          inserted: sql<boolean>`(xmax = 0)`,
          welcomeSentAt: waitlistSignups.welcomeSentAt,
        });
      return { id: r.id, inserted: Boolean(r.inserted), welcomeSentAt: r.welcomeSentAt ?? null };
    },
    async markWelcomeSent(id) {
      await db.update(waitlistSignups).set({ welcomeSentAt: sql`now()` }).where(eq(waitlistSignups.id, id));
    },
    async markTeamNotified(id) {
      await db.update(waitlistSignups).set({ teamNotifiedAt: sql`now()` }).where(eq(waitlistSignups.id, id));
    },
  };
}
