import { bigserial, index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const waitlistSignups = pgTable("waitlist_signups", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  mode: text("mode", { enum: ["business", "idea"] }).notNull(),
  url: text("url"),
  idea: text("idea"),
  audience: text("audience"),
  country: text("country").notNull(),
  model: text("model"),
  stage: text("stage"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  welcomeSentAt: ts("welcome_sent_at"),
  teamNotifiedAt: ts("team_notified_at"),
});

/** One row per submit attempt, keyed by a salted IP hash, for the rate limit. */
export const waitlistAttempts = pgTable(
  "waitlist_attempts",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    ipHash: text("ip_hash").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("waitlist_attempts_ip_time").on(t.ipHash, t.createdAt)],
);
