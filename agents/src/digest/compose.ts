import type { InboxItem } from "../inbox/schema";
import type { AlertRule, AlertRow } from "../monitor/run-store";

/**
 * A8: the digest is built from fixed sentences, days and counts only. It never copies an id, a theme label, a detail
 * value or anything a founder typed, so it cannot carry idea text or an address typed into a project. No promo content.
 */
export const DIGEST_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_ROWS = 5;
/** Words a digest must never contain (checked by tests on every sentence below). */
export const PROMO_WORDS = ["upgrade", "offer", "discount", "deal", "free", "trial", "pricing", "premium", "limited time", "sale", "subscribe", "promo", "buy"] as const;

/** Gates that wait for the founder's answer. A capability request waits for the team, so it has its own section (Q3, #265). */
const GATE_LINE: Record<Exclude<InboxItem["gate"], "alert" | "capability_request">, string> = {
  quote: "A run waits for you to approve its quote",
  monthly_cap: "A run stopped at your monthly limit",
  day_cap: "A run stopped at today's limit",
  brief_change: "A change to your brief waits for your answer",
};
const REQUEST_LINE = { open: "Your request to the team is open", seen: "The team has seen your request" } as const;
const RULE_LINE: Record<AlertRule, string> = {
  theme_recurring: "A theme keeps coming back",
  theme_growing: "A theme is growing",
  visibility_drop: "Your visibility dropped",
  competitor_entered: "A new competitor appeared",
  competitor_event: "A competitor made a move",
};

export type DigestCounts = { waiting: number; alerts: number };
export type Digest = { subject: string; text: string; counts: DigestCounts };
export type DigestInput = { inbox: InboxItem[]; alerts: AlertRow[]; now: Date };

const day = (d: Date) => d.toISOString().slice(0, 10);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function section(title: string, rows: string[]): string[] {
  const shown = rows.slice(0, MAX_ROWS).map((r) => `- ${r}`);
  if (rows.length > MAX_ROWS) shown.push(`  and ${rows.length - MAX_ROWS} more`);
  return [`${title} (${rows.length})`, ...shown, ""];
}

/** Null when there is nothing to report: an empty digest is not sent. */
export function composeDigest({ inbox, alerts, now }: DigestInput): Digest | null {
  // An alert-gate item is the inbox side of a routed alert, which is listed under alerts already.
  const waiting = inbox
    .filter((i): i is InboxItem & { gate: keyof typeof GATE_LINE } => i.status === "open" && i.gate !== "alert" && i.gate in GATE_LINE)
    .map((i) => `${GATE_LINE[i.gate]} (since ${day(i.createdAt)})`);
  const requests = inbox
    .filter((i) => i.status === "open" && i.gate === "capability_request")
    .map((i) => `${REQUEST_LINE[i.outcome === "seen" ? "seen" : "open"]} (since ${day(i.createdAt)})`);
  const since = now.getTime() - DIGEST_WINDOW_MS;
  const fresh = alerts
    .filter((a) => a.status === "routed" && a.rule in RULE_LINE && a.createdAt.getTime() >= since && a.createdAt.getTime() <= now.getTime())
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map((a) => `${RULE_LINE[a.rule]} (${DAY_RE.test(a.day) ? a.day : day(a.createdAt)})`);
  // An open request alone is no reason to mail: the founder owes no answer, so it is listed only beside something that is.
  if (waiting.length === 0 && fresh.length === 0) return null;
  const counts = { waiting: waiting.length, alerts: fresh.length };
  const lines = ["Here is what changed in your Wisentry project.", ""];
  if (waiting.length) lines.push(...section("Waiting for your answer", waiting));
  if (fresh.length) lines.push(...section("New alerts", fresh));
  if (requests.length) lines.push(...section("Your requests to the team", requests));
  return {
    subject: `Your Wisentry digest: ${counts.waiting} waiting, ${counts.alerts} ${counts.alerts === 1 ? "alert" : "alerts"}`,
    text: lines.join("\n").trimEnd(),
    counts,
  };
}
