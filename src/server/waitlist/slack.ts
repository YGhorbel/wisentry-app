import type { SignupRow } from "./submission";

const IDEA_PREVIEW = 500;
const FIELD_PREVIEW = 300;

/** Slack mrkdwn treats &, < and > as control characters; escaping them stops mentions and fake links. */
const esc = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const clip = (s: string, max = FIELD_PREVIEW) => (s.length > max ? `${s.slice(0, max)}…` : s);

export function slackMessage(row: SignupRow, opts: { inserted: boolean }): { text: string; blocks: unknown[] } {
  const title = `${opts.inserted ? "New signup" : "Updated signup"}: ${esc(clip(row.email))}`;
  const pairs: [string, string | null][] = [
    ["Mode", row.mode === "business" ? "Business" : "Idea"],
    ["Country", row.country],
    ["Website", row.url],
    ["Stage", row.stage],
    ["Audience", row.audience],
    ["Model", row.model],
  ];
  const fields = pairs
    .filter((p): p is [string, string] => Boolean(p[1]))
    .map(([k, v]) => ({ type: "mrkdwn", text: `*${k}*\n${esc(clip(v))}` }));
  const blocks: unknown[] = [
    { type: "section", text: { type: "mrkdwn", text: `*${title}*` }, fields },
  ];
  if (row.idea) blocks.push({ type: "section", text: { type: "mrkdwn", text: `*Idea*\n${esc(clip(row.idea, IDEA_PREVIEW))}` } });
  return { text: title, blocks };
}

/** Posts the signup to the team's Slack channel. Throws on a non-2xx reply so the caller can log it. */
export async function notifySlack(
  webhookUrl: string,
  row: SignupRow,
  opts: { inserted: boolean },
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const res = await fetchImpl(webhookUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(slackMessage(row, opts)),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`Slack webhook replied ${res.status}`);
}
