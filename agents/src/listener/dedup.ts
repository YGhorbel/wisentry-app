import { createHash } from "node:crypto";
import type { Engagement } from "./post";

/** Signal and lead deduplicator (S15): near-duplicate hash and viral filter on top of the UNIQUE(project, source, external_id) base layer. */
/** Measured on synthetic 55-word posts: one-word edits give 4 to 5 differing bits, unrelated posts about 30. Guess until real cross-posts exist. */
export const NEAR_DUP_BITS = 6;
const MASK = (1n << 64n) - 1n;

const tokens = (text: string): string[] => text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** 64-bit simhash over 3-word shingles, as 16 hex characters. */
export function simhash64(text: string): string {
  const w = tokens(text);
  const shingles = w.length < 3 ? [w.join(" ")] : Array.from({ length: w.length - 2 }, (_, i) => w.slice(i, i + 3).join(" "));
  const v = new Array<number>(64).fill(0);
  for (const s of shingles) {
    const h = BigInt("0x" + createHash("sha256").update(s).digest("hex").slice(0, 16));
    for (let i = 0; i < 64; i++) v[i] += (h >> BigInt(i)) & 1n ? 1 : -1;
  }
  let out = 0n;
  for (let i = 0; i < 64; i++) if (v[i] > 0) out |= 1n << BigInt(i);
  return (out & MASK).toString(16).padStart(16, "0");
}

export function hamming(a: string, b: string): number {
  let x = BigInt("0x" + a) ^ BigInt("0x" + b);
  let n = 0;
  while (x) { n += Number(x & 1n); x >>= 1n; }
  return n;
}

/** Thresholds are guesses (named so they can be replaced by measured numbers). */
export const VIRAL = { comments: 500, score: 5000, communities: 3 };
export function isViral(p: { engagement?: Engagement; communitiesSeen: number }, t = VIRAL): boolean {
  return (p.engagement?.comments ?? 0) >= t.comments || (p.engagement?.score ?? 0) >= t.score || p.communitiesSeen >= t.communities;
}

const fold = (s: string): string => s.normalize("NFKC").toLowerCase();
/** Returns the rule name only, never the matched phrase. Self-promotion phrases are checked first. */
export function matchesNegative(text: string, negatives: string[], selfPromo: readonly string[]): "self_promotion" | "negative_keyword" | undefined {
  const t = fold(text);
  if (selfPromo.some((p) => t.includes(fold(p)))) return "self_promotion";
  if (negatives.some((n) => n && !selfPromo.includes(n) && t.includes(fold(n)))) return "negative_keyword";
  return undefined;
}
