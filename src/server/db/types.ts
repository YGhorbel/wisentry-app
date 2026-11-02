import type { SignupRow } from "@/server/waitlist/submission";

export type UpsertResult = { id: string; inserted: boolean; welcomeSentAt: Date | null };

/** Storage the join service needs. Implemented by the Aurora Data API store and an in-memory dev store. */
export interface WaitlistStore {
  countRecentAttempts(ipHash: string, since: Date): Promise<number>;
  recordAttempt(ipHash: string, at: Date): Promise<void>;
  upsertSignup(row: SignupRow): Promise<UpsertResult>;
  markWelcomeSent(id: string): Promise<void>;
  markTeamNotified(id: string): Promise<void>;
}
