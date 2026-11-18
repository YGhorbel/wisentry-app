// Eval-only: keep the claim text of shipped insight claims in a local file, so a person can re-read a run later.
// The text goes to this one file in fixtures/insights/results/ (git-ignored). It never goes to traces, logs or the
// summary file (eval-insights-<stamp>.json stays counts and rates only). Do not import this from the app code paths.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type ClaimTextInput = {
  claimType: string; evidenceIds: string[]; text: string; strength: string; kind: string; status: string; reasons?: string[];
};
export type ClaimTextRecord = ClaimTextInput & { niche: string; reasons: string[]; groundedness: "supported" | "partial" | "unsupported" | null };

export const claimDumpName = (stamp: string) => `eval-insights-claims-${stamp}.json`;

export function claimTextRecord(niche: string, c: ClaimTextInput, groundedness: ClaimTextRecord["groundedness"] | undefined): ClaimTextRecord {
  return {
    niche, claimType: c.claimType, status: c.status, strength: c.strength, kind: c.kind,
    evidenceIds: [...c.evidenceIds], reasons: [...(c.reasons ?? [])], text: c.text, groundedness: groundedness ?? null,
  };
}

export function writeClaimDump(dir: string, stamp: string, claims: ClaimTextRecord[]): string {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, claimDumpName(stamp));
  writeFileSync(path, JSON.stringify({ stamp, note: "Claim text for a person to re-read. Local eval artefact; never commit, never send to traces or logs.", claims }, null, 1));
  return path;
}
