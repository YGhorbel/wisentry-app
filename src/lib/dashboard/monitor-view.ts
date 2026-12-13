/**
 * Pure helpers for the digest card, the competitor-changes widget and the watched-pages list (UI5, UI-G4a).
 * Reads the monitor contract (`monitor.ts`) and the page-watch contract (`source/gtm-types.ts`). No fetching here, safe for client components.
 * Sample data is illustrative only: example.com hosts, not a real competitor, page or quote.
 */
import { ALERT_RULE_LABEL, type MonitorAlert, type MonitorAlertList } from "./monitor";
import type { PageWatchStatus } from "./source/gtm-types";
import { COMPETITORS } from "./data";
import type { Sourced } from "./source/types";

export const DIGEST_MAX_LINES = 5;
export const CHANGES_MAX = 5;
/** The watch cap per project is not confirmed. Never show a number for it. */
export const WATCH_CAP_PLACEHOLDER = "[PLACEHOLDER: watch cap]";

/** Pages one project may watch while the monitor is in development. Mirrors MAX_WATCHES_PER_PROJECT in agents/src/pagewatch/run.ts (provisional); the live list shows this number, the sample keeps the placeholder. */
export const WATCH_CAP = 5;

/** What the add and remove actions return, as far as the list needs to know. */
export type WatchWriteResult = { ok: true } | { ok: false; code: string; error?: string };

const WATCH_ERRORS: Record<string, string> = {
  duplicate: "You already watch this page.",
  watch_cap: `You can watch up to ${WATCH_CAP} pages. Remove one to add another.`,
  invalid_url: "That does not look like a page address. Check it and try again.",
  https_only: "Use an address that starts with https://.",
  query_not_allowed: "Remove everything after the ? in the address.",
  banned_host: "We cannot watch pages on that site.",
  not_a_competitor: "Choose one of your competitors.",
  host_not_competitor: "The page must be on this competitor's own website.",
};
const WATCH_CODES: Record<string, string> = {
  invalid: "Check the address and try again.",
  rate_limited: "Too many changes in a short time. Wait a minute and try again.",
  unavailable: "We could not reach the server. Try again in a moment.",
  bad_data: "The server sent an unexpected answer. Try again in a moment.",
  sample: "Sample data cannot be changed.",
  rejected: "That change was not accepted. Check it and try again.",
};

/** A plain sentence for a failed add or remove. Never echoes the address. */
export function watchErrorMessage(r: Extract<WatchWriteResult, { ok: false }>): string {
  return (r.error ? WATCH_ERRORS[r.error] : undefined) ?? WATCH_CODES[r.code] ?? WATCH_CODES.rejected;
}

export type DigestLine = {
  id: string;
  rule: MonitorAlert["rule"];
  text: string;
  /** Numbers from the alert, for example "visibility 42 to 38". Empty when the alert holds none. */
  detail: string;
  day: string;
  evidenceIds: string[];
  evidenceCount: number;
  subjectId: string;
};
export type Digest = { count: number; lines: DigestLine[] };

export type CompetitorChange = {
  id: string;
  day: string;
  entityId?: string;
  watchId?: string;
  evidenceIds: string[];
};

const DAY_MS = 86_400_000;
const dayMs = (day: string) => Date.parse(`${day}T00:00:00.000Z`);

/** Plain names for the numbers the monitor rules store (agents/src/monitor/rules.ts). Unknown keys fall back to spaced words. */
const DETAIL_LABELS: Record<string, string> = {
  items7: "mentions in the last 7 days",
  prev7: "mentions the 7 days before",
  items14: "mentions in the last 14 days",
  days: "days with mentions",
  sources: "sources",
  topShare: "top source share",
  visibility: "visibility",
};
const SHARE_KEYS = new Set(["topShare"]);

/** "label before to after" for each number that changed; unchanged numbers add nothing a reader needs. */
function detailOf(a: MonitorAlert): string {
  const parts: string[] = [];
  for (const [key, after] of Object.entries(a.after)) {
    const before = a.before[key];
    if (typeof after !== "number" || typeof before !== "number" || before === after) continue;
    const show = (n: number) => (SHARE_KEYS.has(key) ? `${Math.round(n * 100)}%` : String(n));
    parts.push(`${DETAIL_LABELS[key] ?? key.replace(/_/g, " ")} ${show(before)} to ${show(after)}`);
  }
  return parts.join(", ");
}

const inWindow = (a: MonitorAlert, refDay: string) => {
  const d = dayMs(a.day);
  const ref = dayMs(refDay);
  return a.status !== "suppressed" && d <= ref && d > ref - 7 * DAY_MS;
};

/** Changes in the 7 days up to `refDay` (inclusive), newest first. Suppressed repeats are not counted. */
export function weeklyDigest(alerts: MonitorAlert[], refDay: string): Digest {
  const rows = alerts.filter((a) => inWindow(a, refDay)).sort((x, y) => y.day.localeCompare(x.day));
  return {
    count: rows.length,
    lines: rows.slice(0, DIGEST_MAX_LINES).map((a) => ({
      id: a.id,
      rule: a.rule,
      text: ALERT_RULE_LABEL[a.rule],
      detail: detailOf(a),
      day: a.day,
      evidenceIds: a.evidenceIds,
      evidenceCount: a.evidenceIds.length,
      subjectId: a.subjectId,
    })),
  };
}

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

/** `competitor_event` alerts (a watched page changed), newest first. Entity and watch ids come from `after`. */
export function competitorChanges(alerts: MonitorAlert[], limit: number = CHANGES_MAX): CompetitorChange[] {
  return alerts
    .filter((a) => a.rule === "competitor_event" && a.status !== "suppressed")
    .sort((x, y) => y.day.localeCompare(x.day))
    .slice(0, Math.max(0, limit))
    .map((a) => ({ id: a.id, day: a.day, entityId: str(a.after.entityId), watchId: str(a.after.watchId), evidenceIds: a.evidenceIds }));
}

/** Host and path only. The full URL goes in a title attribute. */
export function watchPath(url: string): string {
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname === "/" ? "" : u.pathname}`;
  } catch {
    return url;
  }
}

export const WATCH_STATUS: Record<PageWatchStatus, { label: string; note?: string }> = {
  active: { label: "Watching" },
  js_shell: { label: "Needs JavaScript", note: "This page loads with JavaScript. We cannot read it." },
  fetch_failed: { label: "Check failed", note: "The last check failed." },
  unknown: { label: "Unknown", note: "This status is not known to this version." },
};

/** "17 Nov" from an ISO day or timestamp (UTC). Unparseable input is returned as given. */
export function shortDay(value: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

export const SAMPLE_MONITOR_AS_OF = "2026-11-17";

const a = (over: Partial<MonitorAlert> & Pick<MonitorAlert, "id" | "rule" | "day">): MonitorAlert => ({
  subjectKind: "theme",
  subjectId: `sample_${over.id}`,
  before: {},
  after: {},
  evidenceIds: [],
  status: "routed",
  createdAt: `${over.day}T08:00:00.000Z`,
  ...over,
});

/** A quote for each sample evidence id. Sample text, not from any real page. */
export const SAMPLE_EVIDENCE: Record<string, { quote: string; source: string; date: string }> = {
  ev_sample_1: { quote: "Sample plan now starts lower", source: "rival.example.com/pricing", date: "2026-11-17" },
  ev_sample_4: { quote: "Sample feature page rewritten", source: "rival.example.com/features", date: "2026-11-12" },
};

export function sampleMonitorAlerts(): Sourced<MonitorAlertList> {
  const alerts: MonitorAlert[] = [
    a({ id: "al_s1", rule: "competitor_event", subjectKind: "event", day: "2026-11-17", evidenceIds: ["ev_sample_1"], after: { entityId: "sample_rival", watchId: "pw_sample0000000000000a" } }),
    a({ id: "al_s2", rule: "theme_growing", day: "2026-11-16", evidenceIds: ["ev_sample_2", "ev_sample_3"], before: { items7: 8 }, after: { items7: 20 } }),
    a({ id: "al_s7", rule: "theme_growing", day: "2026-11-16", status: "suppressed", reason: "cooldown" }),
    a({ id: "al_s3", rule: "visibility_drop", subjectKind: "entity", day: "2026-11-15", status: "counted", before: { visibility: 42 }, after: { visibility: 38 } }),
    a({ id: "al_s5", rule: "competitor_entered", subjectKind: "entity", day: "2026-11-14", evidenceIds: ["ev_sample_5"] }),
    a({ id: "al_s4", rule: "competitor_event", subjectKind: "event", day: "2026-11-12", evidenceIds: ["ev_sample_4"], after: { entityId: "sample_rival", watchId: "pw_sample0000000000000b" } }),
    a({ id: "al_s6", rule: "theme_recurring", day: "2026-11-03", evidenceIds: ["ev_sample_6"] }),
  ];
  return { status: "ok", mode: "sample", isSample: true, asOf: `${SAMPLE_MONITOR_AS_OF}T08:00:00.000Z`, data: { alerts } };
}

/** Names for the sample entity ids. A live source passes the project's competitors instead. */
export const SAMPLE_ENTITY_NAMES: Record<string, string> = { sample_rival: COMPETITORS[0]?.name ?? "Sample competitor" };
