import { SourceError, type Pay } from "../listener/sources/types";
import type { LinkupClient } from "./client";

/** Standard fetch first; one pro + JS-render retry when the page is empty/short or a bot-challenge page. Every call is quoted through `pay`. */
const SHORT_PAGE = 400;
const CHALLENGE_MAX = 3000; // a long page that merely mentions the phrase is not a challenge page
const CHALLENGE = /prove your humanity|verify you are (a )?human|are you a robot/i;
const looksBlocked = (md: string): boolean => md.length < CHALLENGE_MAX && CHALLENGE.test(md);

/** P2: a removed or deleted thread is not evidence. Fold quotes and accents first; a long page that merely mentions a removal is kept. */
const GONE_MAX = 3000;
const GONE = /^\W*\[(deleted|removed)\]\W*$|(this|the) (thread|post|comment|page|topic) (has been|was|is|got) (removed|deleted)|page not found|this page (is|isn't) (not )?available|(thread|post|page) (no longer exists|does not exist)/i;
const fold = (s: string): string => s.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/\s+/g, " ").trim();
export const looksGone = (md: string): boolean => md.length < GONE_MAX && GONE.test(fold(md));

export async function fetchMarkdown(client: LinkupClient, url: string, pay: Pay, opts: { proFirst?: boolean; signal?: AbortSignal; maxChars?: number } = {}): Promise<string> {
  const pro = () => client.fetch({ url, mode: "pro", renderJs: true }, pay, opts.signal);
  const usable = (md: string): boolean => md.trim().length > 0 && !looksBlocked(md);
  let md: string;
  if (opts.proFirst) md = (await pro()).markdown;
  else {
    const std = (await client.fetch({ url }, pay, opts.signal)).markdown;
    md = std;
    if (looksGone(std)) throw new SourceError("not_found"); // no paid retry for a dead page
    if (std.trim().length < SHORT_PAGE || looksBlocked(std)) {
      // One paid retry, never a loop. A short but real page is kept if the retry is refused, fails or comes back unusable.
      try { md = (await pro()).markdown; } catch (e) {
        if (!usable(std) || (e instanceof SourceError && (e.kind === "auth" || e.kind === "payment"))) throw e;
        md = std;
      }
      if (!usable(md) && usable(std)) md = std;
    }
  }
  if (looksGone(md)) throw new SourceError("not_found");
  if (looksBlocked(md)) throw new SourceError("blocked");
  if (md.trim().length === 0) throw new SourceError("not_found");
  return md.slice(0, opts.maxChars ?? 200_000);
}
