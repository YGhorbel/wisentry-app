import { SourceError, type Pay } from "../listener/sources/types";
import type { LinkupClient } from "./client";

/** Standard fetch first; one pro + JS-render retry when the page is empty/short or a bot-challenge page. Every call is quoted through `pay`. */
const SHORT_PAGE = 400;
const CHALLENGE_MAX = 3000; // a long page that merely mentions the phrase is not a challenge page
const CHALLENGE = /prove your humanity|verify you are (a )?human|are you a robot/i;
const looksBlocked = (md: string): boolean => md.length < CHALLENGE_MAX && CHALLENGE.test(md);

export async function fetchMarkdown(client: LinkupClient, url: string, pay: Pay, opts: { proFirst?: boolean; signal?: AbortSignal; maxChars?: number } = {}): Promise<string> {
  const pro = () => client.fetch({ url, mode: "pro", renderJs: true }, pay, opts.signal);
  let md: string;
  if (opts.proFirst) md = (await pro()).markdown;
  else {
    md = (await client.fetch({ url }, pay, opts.signal)).markdown;
    if (md.trim().length < SHORT_PAGE || looksBlocked(md)) md = (await pro()).markdown; // one retry, never a loop
  }
  if (looksBlocked(md)) throw new SourceError("blocked");
  if (md.trim().length === 0) throw new SourceError("not_found");
  return md.slice(0, opts.maxChars ?? 200_000);
}
