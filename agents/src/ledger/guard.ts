import type { MastraDBMessage } from "@mastra/core/agent";
import type { Processor, ProcessOutputResultArgs } from "@mastra/core/processors";
import { logFailure } from "../brief/log";
import { EVIDENCE_ID_RE } from "./schema";
import type { LedgerStore } from "./store";

/**
 * Output processor (02-agent-design.md 3.1 rule 1, 8): an agent answer that cites an evidence id the ledger does not hold is blocked.
 * It fails closed: no project id in the request, a ledger lookup error, or too many ids all block the answer.
 * It reads the answer text (`result.text` and the text parts of the messages). The structured object itself is not passed to
 * processors, so structured-output agents must use `jsonPromptInjection` (the JSON then is the text), and `verifyClaims` rule 1
 * is the second line of defence for anything that gets past.
 */
export const LEDGER_PROJECT_KEY = "ledgerProjectId";
export const MAX_CITED_IDS = 200;
/** Longer answers are blocked, not scanned: the scan must stay cheap whatever the model writes. */
export const MAX_ANSWER_CHARS = 1_000_000;

export type GuardMetadata = { unknown?: number; malformed?: number };
export type GuardDeps = { knownIds: LedgerStore["knownIds"]; requireCitation?: boolean };

const TOKEN_RE = /\bev_[A-Za-z0-9_-]*/g;
// Bounded so a crafted answer cannot make the scan slow; a list longer than this has more than 200 entries anyway.
const ID_LIST_RE = /"evidenceIds"\s*:\s*\[([^\]]{0,6000})\]/g;
const ID_LIST_OPEN_RE = /"evidenceIds"\s*:\s*\[/g;

function textOf(messages: MastraDBMessage[], result: ProcessOutputResultArgs["result"]): string[] {
  const out = [result.text ?? ""];
  for (const s of result.steps ?? []) if (typeof (s as { text?: unknown }).text === "string") out.push((s as { text: string }).text);
  for (const m of messages) {
    const parts = (m.content as { parts?: Array<{ type?: string; text?: unknown }> } | undefined)?.parts ?? [];
    for (const p of parts) if (p.type === "text" && typeof p.text === "string") out.push(p.text);
  }
  return out;
}

/** JSON can spell any character as \uXXXX; a downstream JSON.parse would read it, so the scan reads the decoded text as well. */
const decode = (t: string): string => t.replace(/\\u([0-9a-fA-F]{4})/g, (_m, h: string) => String.fromCharCode(parseInt(h, 16))).normalize("NFKC");

/** Everything in the text that claims to be an evidence id: ev_ tokens anywhere, and every entry of an "evidenceIds" list. */
export function citedIds(texts: string[]): { ids: Set<string>; malformed: number } {
  const ids = new Set<string>();
  const bad = new Set<string>();
  let malformed = 0;
  const take = (s: string) => (EVIDENCE_ID_RE.test(s) ? ids.add(s) : bad.add(s));
  // The text as written, decoded, and with all parts joined (an id can be split across parts).
  const variants = new Set<string>();
  const unique = [...new Set(texts)]; // the same answer text arrives as result, step and message part
  for (const t of unique.length > 1 ? [...unique, unique.join("")] : unique) { variants.add(t); variants.add(decode(t)); }
  for (const t of variants) {
    for (const m of t.matchAll(TOKEN_RE)) take(m[0]);
    let lists = 0;
    for (const list of t.matchAll(ID_LIST_RE)) {
      lists++;
      for (const piece of list[1].split(",")) {
        const p = piece.trim();
        if (p === "") continue;
        const q = /^"(.*)"$/s.exec(p);
        if (q) take(q[1]); else malformed++; // a number, null or bare word where an id belongs
      }
    }
    const opened = [...t.matchAll(ID_LIST_OPEN_RE)].length;
    if (opened > lists) malformed += opened - lists; // an unterminated or oversized list
  }
  return { ids, malformed: malformed + bad.size };
}

export class EvidenceIdGuard implements Processor<"evidence-id-guard", GuardMetadata> {
  readonly id = "evidence-id-guard" as const;
  readonly name = "Evidence id guard";
  constructor(private readonly deps: GuardDeps) {}

  async processOutputResult({ messages, result, requestContext, abort }: ProcessOutputResultArgs<GuardMetadata>): Promise<MastraDBMessage[]> {
    const block = (reason: string, metadata?: GuardMetadata): never => {
      console.warn(JSON.stringify({ level: "warn", step: "ledger.guard", reason, ...metadata }));
      return abort(reason, metadata ? { metadata } : undefined);
    };
    const projectId = requestContext?.get(LEDGER_PROJECT_KEY);
    if (typeof projectId !== "string" || projectId.trim() === "") return block("Evidence check could not run: no project in the request");

    const texts = textOf(messages, result);
    if (texts.reduce((n, t) => n + t.length, 0) > MAX_ANSWER_CHARS) return block("Answer is too large to check");
    const { ids, malformed } = citedIds(texts);
    if (ids.size + malformed > MAX_CITED_IDS) return block("Answer cites too many evidence ids");
    if (ids.size === 0 && malformed === 0) return this.deps.requireCitation ? block("Answer cites no evidence") : messages;

    let unknown = 0;
    if (ids.size > 0) {
      let known: Set<string>;
      try {
        known = await this.deps.knownIds(projectId, [...ids]);
      } catch (e) {
        logFailure("ledger.guard", e);
        return block("Evidence ledger unavailable, answer blocked");
      }
      unknown = [...ids].filter((i) => !known.has(i)).length;
    }
    if (unknown > 0 || malformed > 0) return block("Answer cites evidence that is not in the ledger", { unknown, malformed });
    return messages;
  }
}
