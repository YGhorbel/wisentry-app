import "server-only";
import { RDSDataClient } from "@aws-sdk/client-rds-data";
import { and, count, eq, gt, isNull, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/aws-data-api/pg";
import type { WaitlistConfig } from "@/server/config";
import { waitlistAttempts, waitlistSignups } from "./schema";
import type { WaitlistStore } from "./types";

const RESUME_RETRIES = 8;
const RESUME_WAIT_MS = 3000;

/**
 * Aurora pauses when idle to save cost and takes ~15 s to wake. The Data API answers with
 * DatabaseResumingException meanwhile, so retry those (up to ~24 s) and nothing else.
 */
function wakingClient(client: RDSDataClient, sleep: (ms: number) => Promise<void>): RDSDataClient {
  const send = async (...args: unknown[]) => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await (client.send as (...a: unknown[]) => Promise<unknown>)(...args);
      } catch (e) {
        if (!(e instanceof Error && e.name === "DatabaseResumingException") || attempt >= RESUME_RETRIES) throw e;
        await sleep(RESUME_WAIT_MS);
      }
    }
  };
  return Object.assign(Object.create(client), { send }) as RDSDataClient;
}

/** Aurora Serverless store over the RDS Data API (HTTPS + IAM; no connection pool, no DB password in the app). */
export function createDataApiStore(
  cfg: WaitlistConfig["db"],
  region: string,
  client?: RDSDataClient,
  opts: { sleep?: (ms: number) => Promise<void> } = {},
): WaitlistStore {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const db = drizzle({
    client: wakingClient(client ?? new RDSDataClient({ region }), sleep),
    database: cfg.database,
    resourceArn: cfg.resourceArn,
    secretArn: cfg.secretArn,
  });

  return {
    async warmUp() {
      await db.execute(sql`select 1`);
    },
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
    async claimWelcome(id) {
      const claimed = await db
        .update(waitlistSignups)
        .set({ welcomeSentAt: sql`now()` })
        .where(and(eq(waitlistSignups.id, id), isNull(waitlistSignups.welcomeSentAt)))
        .returning({ id: waitlistSignups.id });
      return claimed.length > 0;
    },
    async releaseWelcome(id) {
      await db.update(waitlistSignups).set({ welcomeSentAt: null }).where(eq(waitlistSignups.id, id));
    },
    async markTeamNotified(id) {
      await db.update(waitlistSignups).set({ teamNotifiedAt: sql`now()` }).where(eq(waitlistSignups.id, id));
    },
  };
}
