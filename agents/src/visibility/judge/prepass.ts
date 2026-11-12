import type { Entity } from "../types";

export type Passage = { id: string; start: number; end: number };
export type Candidate = { entityId: string; firstOffset: number; passages: Passage[] };
const MAX_PASSAGES = 12;
const FOLLOWING = 2;

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Sentence spans of cleaned text (end exclusive). A dot inside "lumen.example" is not a sentence end. */
function sentences(text: string): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  let start = 0;
  const push = (s: number, e: number) => { while (s < e && /\s/.test(text[s])) s++; while (e > s && /\s/.test(text[e - 1])) e--; if (e > s) out.push({ start: s, end: e }); };
  for (const m of text.matchAll(/[.!?]+["')\]]*\s+|\n+/g)) {
    const i = m.index ?? 0;
    const punct = /^[.!?]+["')\]]*/.exec(m[0])?.[0].length ?? 0;
    push(start, i + punct);
    start = i + m[0].length;
  }
  push(start, text.length);
  return out;
}

/**
 * Whole-word, case-insensitive hits of each entity's name, aliases and domains in the cleaned answer. An entity with no hit is not returned,
 * so it never costs a model call. A passage is the sentence with a hit plus up to two following sentences; overlapping ones merge.
 */
export function findCandidates(clean: string, entities: Pick<Entity, "id" | "name" | "aliases" | "domains">[]): Candidate[] {
  const sents = sentences(clean);
  const out: Candidate[] = [];
  for (const e of entities) {
    const terms = [e.name, ...e.aliases, ...e.domains].map((t) => t.trim()).filter((t) => t.length >= 2);
    if (terms.length === 0) continue;
    const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${[...new Set(terms)].sort((a, b) => b.length - a.length).map(esc).join("|")})(?![\\p{L}\\p{N}])`, "giu");
    const hits = [...clean.matchAll(re)].map((m) => m.index ?? 0);
    if (hits.length === 0) continue;
    const spans: { start: number; end: number }[] = [];
    for (const h of hits) {
      const si = sents.findIndex((s) => h >= s.start && h < s.end);
      if (si < 0) continue;
      const span = { start: sents[si].start, end: sents[Math.min(sents.length - 1, si + FOLLOWING)].end };
      const last = spans[spans.length - 1];
      if (last && span.start <= last.end) last.end = Math.max(last.end, span.end);
      else spans.push(span);
    }
    out.push({ entityId: e.id, firstOffset: hits[0], passages: spans.slice(0, MAX_PASSAGES).map((s, i) => ({ id: `p${i + 1}`, ...s })) });
  }
  return out;
}
