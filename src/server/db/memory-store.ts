import { randomUUID } from "node:crypto";
import type { SignupRow } from "@/server/waitlist/submission";
import type { WaitlistStore } from "./types";

type Stored = SignupRow & { id: string; welcomeSentAt: Date | null; teamNotifiedAt: Date | null };

/** Local-dev stand-in for the database. Data lives in this process only. */
export function createMemoryStore(): WaitlistStore & { dump(): Stored[] } {
  const signups = new Map<string, Stored>();
  const attempts: { ipHash: string; at: Date }[] = [];
  const byId = (id: string) => [...signups.values()].find((s) => s.id === id);

  return {
    async warmUp() {},
    async countRecentAttempts(ipHash, since) {
      return attempts.filter((a) => a.ipHash === ipHash && a.at > since).length;
    },
    async recordAttempt(ipHash, at) {
      attempts.push({ ipHash, at });
    },
    async upsertSignup(row) {
      const existing = signups.get(row.email);
      if (existing) {
        signups.set(row.email, { ...existing, ...row });
        return { id: existing.id, inserted: false, welcomeSentAt: existing.welcomeSentAt };
      }
      const id = randomUUID();
      signups.set(row.email, { ...row, id, welcomeSentAt: null, teamNotifiedAt: null });
      return { id, inserted: true, welcomeSentAt: null };
    },
    async claimWelcome(id) {
      const s = byId(id);
      if (!s || s.welcomeSentAt) return false;
      s.welcomeSentAt = new Date();
      return true;
    },
    async releaseWelcome(id) {
      const s = byId(id);
      if (s) s.welcomeSentAt = null;
    },
    async markTeamNotified(id) {
      const s = byId(id);
      if (s) s.teamNotifiedAt = new Date();
    },
    dump: () => [...signups.values()],
  };
}
