import type { WaitlistStore } from "@/server/db/types";
import { parseSubmission, type JoinResult, type SignupRow } from "./submission";

export type JoinDeps = {
  store: WaitlistStore;
  verifyTurnstile(token: string, ip: string | null): Promise<boolean>;
  sendWelcome(row: SignupRow): Promise<void>;
  notifyTeam(row: SignupRow, opts: { inserted: boolean }): Promise<void>;
  /** Runs work after the response is sent (`after` in production). */
  defer(task: () => Promise<void>): void;
  ipHash(ip: string | null): string;
  now(): Date;
  /** Must never receive the email address or the idea text. */
  log(event: string, detail?: Record<string, unknown>): void;
};

export const WARM_UP_GAP_MS = 60 * 1000;

export const RATE_LIMIT = { max: 5, windowMs: 10 * 60 * 1000 };

const errorName = (e: unknown) => (e instanceof Error ? e.name : "unknown");

/**
 * Handles one waitlist submit. Only the database write decides success; the welcome email and the
 * Slack ping run afterwards and their failures are logged, never shown to the person.
 */
export async function joinWaitlist(input: unknown, ctx: { ip: string | null }, deps: JoinDeps): Promise<JoinResult> {
  const parsed = parseSubmission(input);
  if (!parsed.ok) {
    // Field names only: the values are personal data.
    deps.log("waitlist.invalid", { fields: Object.keys(parsed.fieldErrors) });
    return { ok: false, reason: "invalid", fieldErrors: parsed.fieldErrors };
  }
  // Bots get the same answer as people, so they learn nothing.
  if (parsed.honeypot) {
    deps.log("waitlist.honeypot");
    return { ok: true };
  }

  if (!(await deps.verifyTurnstile(parsed.turnstileToken, ctx.ip))) {
    // hadToken=false means the bot-check widget never produced a token (script blocked or not loaded).
    deps.log("waitlist.verify_failed", { hadToken: parsed.turnstileToken !== "" });
    return { ok: false, reason: "verify" };
  }

  const now = deps.now();
  const key = deps.ipHash(ctx.ip);
  let saved;
  try {
    const recent = await deps.store.countRecentAttempts(key, new Date(now.getTime() - RATE_LIMIT.windowMs));
    await deps.store.recordAttempt(key, now);
    if (recent >= RATE_LIMIT.max) {
      deps.log("waitlist.rate_limited", { ipKey: key.slice(0, 8) });
      return { ok: false, reason: "rate_limited" };
    }
    saved = await deps.store.upsertSignup(parsed.row);
  } catch (e) {
    deps.log("waitlist.save_failed", { error: errorName(e) });
    return { ok: false, reason: "error" };
  }

  const { row } = parsed;
  const { id, inserted, welcomeSentAt } = saved;
  deps.log("waitlist.saved", { id, inserted });
  if (welcomeSentAt === null) {
    deps.defer(async () => {
      try {
        // Claim first so two quick submits for one address cannot both send.
        if (!(await deps.store.claimWelcome(id))) return;
      } catch (e) {
        deps.log("waitlist.welcome_failed", { id, error: errorName(e) });
        return;
      }
      try {
        await deps.sendWelcome(row);
      } catch (e) {
        deps.log("waitlist.welcome_failed", { id, error: errorName(e) });
        await deps.store.releaseWelcome(id).catch(() => {});
      }
    });
  }
  deps.defer(async () => {
    try {
      await deps.notifyTeam(row, { inserted });
      await deps.store.markTeamNotified(id);
    } catch (e) {
      deps.log("waitlist.notify_failed", { id, error: errorName(e) });
    }
  });
  return { ok: true };
}

/**
 * Wakes a paused database before someone submits. Runs at most once a minute, so it cannot be used
 * to keep the database awake around the clock, and never throws: a failed warm-up only means the
 * first submit is slower.
 */
export function createWarmUp(deps: Pick<JoinDeps, "store" | "now" | "log">): () => Promise<void> {
  let lastAttempt = Number.NEGATIVE_INFINITY;
  return async () => {
    const now = deps.now().getTime();
    if (now - lastAttempt < WARM_UP_GAP_MS) return;
    lastAttempt = now;
    try {
      await deps.store.warmUp();
    } catch (e) {
      lastAttempt = Number.NEGATIVE_INFINITY;
      deps.log("waitlist.warmup_failed", { error: errorName(e) });
    }
  };
}
