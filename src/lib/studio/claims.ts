/**
 * #177 item 2: what AI answer engines say about the brand, checked against the founder's facts (the Brief and the brand's own pages).
 * Read from the agents server through GET /api/studio/claims. Strict, so an id, a key or any stray field is rejected before the browser.
 * Links must be http(s). Claim and fact text are data shown as text, never markup or instructions.
 */
import { z } from "zod";
import { VERDICTS } from "./claim-labels";

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const HttpUrl = z.string().max(2000).regex(/^https?:\/\//i);
const Label = z.enum(VERDICTS);
const Cause = z.enum(["no_facts", "not_checked", "unclear", "bad_verdict", "error", "budget"]);
const Surface = z.enum(["api", "scraped"]);
const count = z.number().int().min(0).max(10_000);

export const ClaimRowSchema = z.strictObject({
  promptText: z.string().max(2000),
  engineId: z.string().max(40).regex(/^[a-z0-9-]+$/),
  day: Day,
  surface: Surface,
  claim: z.string().min(1).max(500),
  label: Label,
  cause: Cause.optional(),
  facts: z.array(z.strictObject({ text: z.string().max(300), origin: z.enum(["founder", "site"]), url: HttpUrl.optional() })).max(5),
  citations: z.array(z.strictObject({ url: HttpUrl, title: z.string().max(200), domain: z.string().max(253) })).max(10),
});
export const ClaimsCheckSchema = z.strictObject({
  today: Day,
  window: z.strictObject({ from: Day, to: Day, days: z.union([z.literal(7), z.literal(30), z.literal(90)]) }),
  checked: z.boolean(),
  counts: z.strictObject({ supported: count, contradicted: count, unverified: count }),
  claims: z.array(ClaimRowSchema).max(50),
});
export type ClaimRow = z.infer<typeof ClaimRowSchema>;
export type ClaimsCheck = z.infer<typeof ClaimsCheckSchema>;

export function claimLabel(row: Pick<ClaimRow, "label" | "cause">): string {
  if (row.label === "supported") return "Matches your facts";
  if (row.label === "contradicted") return "Contradicts your facts";
  if (row.cause === "not_checked") return "Not checked yet";
  if (row.cause === "no_facts") return "No facts to check against";
  return "Can't tell";
}

/** How the answer was read. API answers can differ from what a person sees in the engine's app. */
export const viaLabel = (surface: ClaimRow["surface"]): string => (surface === "api" ? "via the API" : "via the engine's website");

const ENGINE_NAMES: Record<string, string> = { chatgpt: "ChatGPT", claude: "Claude", gemini: "Gemini", perplexity: "Perplexity", "google-ai-overview": "AI Overviews" };
/** The agents engine labels; an unknown id is shown as is. */
export const engineName = (id: string): string => ENGINE_NAMES[id] ?? id;

export const factOriginLabel = (origin: ClaimRow["facts"][number]["origin"]): string => (origin === "founder" ? "You confirmed" : "Your site");

/** SAMPLE: illustrative only, shown when Studio is not in development. Not a real brand, answer or citation. */
export const SAMPLE_CLAIMS: ClaimsCheck = {
  today: "2026-11-11",
  window: { from: "2026-10-13", to: "2026-11-11", days: 30 },
  checked: true,
  counts: { supported: 1, contradicted: 1, unverified: 1 },
  claims: [
    {
      promptText: "Sample prompt: where can I buy a vitamin C serum in Europe", engineId: "chatgpt", day: "2026-11-10", surface: "api",
      claim: "Sample Brand ships to Germany and nowhere else in the EU.", label: "contradicted",
      facts: [{ text: "Countries: Germany, France, Spain", origin: "founder" }],
      citations: [{ url: "https://example.com/sample-review", title: "Sample review", domain: "example.com" }],
    },
    {
      promptText: "Sample prompt: gentle vitamin C serum for sensitive skin", engineId: "perplexity", day: "2026-11-09", surface: "api",
      claim: "Sample Brand makes a fragrance-free vitamin C serum.", label: "supported",
      facts: [{ text: "Our serum is fragrance-free.", origin: "site", url: "https://example.com/sample-product" }],
      citations: [{ url: "https://example.org/sample-guide", title: "Sample guide", domain: "example.org" }],
    },
    {
      promptText: "Sample prompt: vitamin C serum with a refill option", engineId: "claude", day: "2026-11-08", surface: "api",
      claim: "Sample Brand offers refills by subscription.", label: "unverified", cause: "no_facts", facts: [], citations: [],
    },
  ],
};
