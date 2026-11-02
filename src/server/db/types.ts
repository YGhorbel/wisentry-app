import type { SignupRow } from "@/server/waitlist/submission";

export type UpsertResult = { id: string; inserted: boolean; welcomeSentAt: Date | null };

/** Storage the join service needs. Implemented by the Aurora Data API store and an in-memory dev store. */
export interface WaitlistStore {
  /** A trivial query that wakes a paused database. */
  warmUp(): Promise<void>;
  countRecentAttempts(ipHash: string, since: Date): Promise<number>;
  recordAttempt(ipHash: string, at: Date): Promise<void>;
  upsertSignup(row: SignupRow): Promise<UpsertResult>;
  /** Atomically sets welcome_sent_at if still empty; true means this caller should send the email. */
  claimWelcome(id: string): Promise<boolean>;
  /** Clears the claim after a failed send so a later submit can retry. */
  releaseWelcome(id: string): Promise<void>;
  markTeamNotified(id: string): Promise<void>;
}
