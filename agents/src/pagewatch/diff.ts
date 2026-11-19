/**
 * Competitor page watch: our own text comparison. The page text comes from `cleanHtml` (hidden text already dropped).
 * A page is compared as a bag of segments (one per line and sentence), so moving a paragraph is not a change.
 */
export const NOISE_MIN_LINES = 1;
export const NOISE_MIN_CHARS = 20;

/** For hashing: NFKC and all whitespace runs collapsed to one space. */
export const normaliseText = (s: string): string => s.normalize("NFKC").replace(/\s+/g, " ").trim();

/** Lines, then sentences inside each line. Segments are substrings of the input (trimmed), so a segment can be quoted from the stored text. */
export function segments(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split("\n")) {
    for (const part of line.split(/(?<=[.!?])\s+/)) {
      const t = part.trim();
      if (t) out.push(t);
    }
  }
  return out;
}

export type SegmentDiff = { added: string[]; removed: string[] };

function minus(a: string[], b: string[]): string[] {
  const left = new Map<string, number>();
  for (const s of b) left.set(s, (left.get(s) ?? 0) + 1);
  const out: string[] = [];
  for (const s of a) {
    const n = left.get(s) ?? 0;
    if (n > 0) left.set(s, n - 1);
    else out.push(s);
  }
  return out;
}

export function diffSegments(oldText: string, newText: string): SegmentDiff {
  const o = segments(oldText);
  const n = segments(newText);
  return { added: minus(n, o), removed: minus(o, n) };
}

/** A change is worth an event when at least one line changed and the changed lines hold at least 20 characters (provisional; tune on fixtures). */
export function passesNoiseFloor(d: SegmentDiff): boolean {
  const lines = d.added.length + d.removed.length;
  const chars = [...d.added, ...d.removed].reduce((n, s) => n + s.length, 0);
  return lines >= NOISE_MIN_LINES && chars >= NOISE_MIN_CHARS;
}
