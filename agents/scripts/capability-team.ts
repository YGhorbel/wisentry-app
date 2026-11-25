// Q3 (#265): the team's console for the capability loop, with no HTTP route. Admin only, run by hand.
//   DATABASE_URL=... npx tsx scripts/capability-team.ts list [--days 1-90] [--topics]
//   DATABASE_URL=... npx tsx scripts/capability-team.ts outcome --topic <gap topic> --outcome seen|not_planned|added [--gap-type not_known_yet]
// `list` prints the cross-project capability-miss buckets that reach CROSS_PROJECT_MIN distinct owners: a day, ids, enums and counts.
// `list --topics` prints instead the buckets of open capability requests made in the --days whole UTC days before today that reach the
// same floor: the gap type, the topic id and the owner count, so the team sees which topics recur across projects.
// `outcome` sets one enum on the bucket of open capability requests through setCapabilityOutcome and prints the fixed result.
// Never printed: a bucket under the threshold or any count of one, ask text, a project id or a user id. Bad args never open the database.
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import pg from "pg";
import { z } from "zod";
import { CAPABILITY_MISSES_RETENTION_DAYS, CROSS_PROJECT_MIN, MissInputSchema, utcDay, type MissBucket } from "../src/capability/schema";
import type { CapabilityMissStore } from "../src/capability/store";
import { internalOwnerRuleFromEnv } from "../src/capability/internal-owner";
import { createPgCapabilityMissStore } from "../src/capability/store-pg";
import { GapTopic, GapTypeStandIn } from "../src/chat/context";
import { setCapabilityOutcome } from "../src/inbox/outcome";
import { CAPABILITY_OUTCOMES, outcomeCutoff } from "../src/inbox/schema";
import { pgInboxStore, type OutcomeStore, type OutcomeTopicStore, type TopicBucket } from "../src/inbox/store";

const USAGE = [
  `usage: capability-team list [--days 1-${CAPABILITY_MISSES_RETENTION_DAYS}] [--topics]`,
  `       capability-team outcome --topic <gap topic> --outcome ${CAPABILITY_OUTCOMES.join("|")} [--gap-type not_known_yet]`,
].join("\n");
const DAY_MS = 86_400_000;
const DEFAULT_DAYS = 30;

const ListArgs = z.strictObject({
  days: z.coerce.number().int().min(1).max(CAPABILITY_MISSES_RETENTION_DAYS).default(DEFAULT_DAYS),
  topics: z.literal(true).optional(),
});
const OutcomeArgs = z.strictObject({ topic: GapTopic, outcome: z.enum(CAPABILITY_OUTCOMES), "gap-type": GapTypeStandIn.default("not_known_yet") });
type Command = { kind: "list"; days: number; topics: boolean } | { kind: "outcome"; topicId: GapTopic; gapType: z.infer<typeof GapTypeStandIn>; outcome: (typeof CAPABILITY_OUTCOMES)[number] };

function parse(argv: string[]): Command | null {
  try {
    const { values, positionals } = parseArgs({
      args: argv, allowPositionals: true, strict: true,
      options: { days: { type: "string" }, topics: { type: "boolean" }, topic: { type: "string" }, outcome: { type: "string" }, "gap-type": { type: "string" } },
    });
    if (positionals.length !== 1) return null;
    if (positionals[0] === "list") {
      const a = ListArgs.safeParse(values);
      return a.success ? { kind: "list", days: a.data.days, topics: a.data.topics === true } : null;
    }
    if (positionals[0] === "outcome") {
      const a = OutcomeArgs.safeParse(values);
      return a.success ? { kind: "outcome", topicId: a.data.topic, gapType: a.data["gap-type"], outcome: a.data.outcome } : null;
    }
    return null;
  } catch {
    return null;
  }
}

const Day = z.iso.date();
/**
 * A bucket line, or null. The store already clamps to CROSS_PROJECT_MIN; this checks it again and checks every printed field against
 * its enum, so a store that hands back a small bucket or a free-text value prints nothing of it.
 */
function line(b: MissBucket): string | null {
  if (!Number.isInteger(b.owners) || b.owners < CROSS_PROJECT_MIN || !Number.isInteger(b.n) || b.n < b.owners) return null;
  const m = MissInputSchema.safeParse({ widgetGroup: b.widgetGroup, closestWidgetId: b.closestWidgetId, reason: b.reason });
  if (!m.success || !Day.safeParse(b.day).success) return null;
  return `day=${b.day} group=${m.data.widgetGroup} widget=${m.data.closestWidgetId} reason=${m.data.reason} owners=${b.owners} n=${b.n}`;
}

const TopicLine = z.strictObject({ topicId: GapTopic, gapType: GapTypeStandIn, owners: z.number().int().min(CROSS_PROJECT_MIN) });
/** A topic bucket line, or null: the same double check as `line`, on the topic enum, the gap type and the owner floor. */
function topicLine(b: TopicBucket): string | null {
  const t = TopicLine.safeParse(b);
  return t.success ? `gap=${t.data.gapType} topic=${t.data.topicId} owners=${t.data.owners}` : null;
}

export type TeamStores = { misses: CapabilityMissStore; outcomes: OutcomeStore & OutcomeTopicStore; close: () => Promise<void> };
export type Deps = {
  openStores: (databaseUrl: string) => TeamStores;
  out: (s: string) => void;
  err: (s: string) => void;
  now?: () => Date;
};

/** Returns the exit code: 0 done, 1 refused (too few owners) or a store failure, 2 bad args or no database. */
export async function main(argv: string[], env: Record<string, string | undefined>, deps: Deps): Promise<number> {
  const cmd = parse(argv);
  if (!cmd) {
    deps.err(USAGE);
    return 2;
  }
  const url = env.DATABASE_URL?.trim();
  if (!url) {
    deps.err("DATABASE_URL is required");
    return 2;
  }
  const now = (deps.now ?? (() => new Date()))();
  const db = deps.openStores(url);
  try {
    if (cmd.kind === "list") {
      const range = { from: utcDay(new Date(now.getTime() - (cmd.days - 1) * DAY_MS)), to: utcDay(now) };
      // --topics: the --days whole UTC days before today; the store also stops at today's 00:00 UTC (outcomeCutoff), as outcomes do.
      const window = { since: new Date(outcomeCutoff(now).getTime() - cmd.days * DAY_MS), now };
      const lines = cmd.topics
        ? (await db.outcomes.topicBuckets(window, CROSS_PROJECT_MIN)).map(topicLine).filter((l): l is string => l !== null)
        : (await db.misses.crossProject(range, CROSS_PROJECT_MIN)).map(line).filter((l): l is string => l !== null);
      for (const l of lines) deps.out(l);
      if (lines.length === 0) deps.out("capability-team: no bucket at the owner threshold");
      return 0;
    }
    const r = await setCapabilityOutcome(
      { outcomes: db.outcomes, clock: () => now },
      { bucket: { topicId: cmd.topicId, gapType: cmd.gapType }, outcome: cmd.outcome },
    );
    deps.out(`capability-team: outcome result=${r.ok ? r.result : r.error}`);
    return r.ok ? 0 : r.error === "too_few_owners" ? 1 : 2;
  } catch {
    deps.err("capability-team: failed (could not read or write the capability tables)");
    return 1;
  } finally {
    await db.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2), process.env, {
    openStores: (connectionString) => {
      const pool = new pg.Pool({ connectionString, max: 1 });
      // Q2: the miss buckets leave out the owners in INTERNAL_OWNER_IDS and every pgtest- project.
      return { misses: createPgCapabilityMissStore(pool, { isInternalOwner: internalOwnerRuleFromEnv(process.env) }), outcomes: pgInboxStore(pool), close: () => pool.end() };
    },
    out: (s) => console.log(s),
    err: (s) => console.error(s),
  });
}
