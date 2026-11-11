import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";

/** Post (02-agent-design.md 3, 04-build-order.md 3.2) and Signal. Author is never stored; post text lives only in ledger_sources. */
const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
export function randomSuffix(n = 20): string {
  const b = randomBytes(n);
  let s = "";
  for (let i = 0; i < n; i++) s += ALPHABET[b[i] % ALPHABET.length];
  return s;
}
export const POST_ID_RE = /^pst_[a-z0-9]{20}$/;
export const RUN_ID_RE = /^run_[a-z0-9]{20}$/;
export const newPostId = (): string => `pst_${randomSuffix()}`;
export const newRunId = (): string => `run_${randomSuffix()}`;

export const PostKind = z.enum(["pain", "hiring", "funding", "mention"]);
export type PostKind = z.infer<typeof PostKind>;
export const AgeBasis = z.enum(["source", "page_text", "id_estimate", "unknown"]);
export type AgeBasis = z.infer<typeof AgeBasis>;
const iso = z.iso.datetime({ offset: true });
export const Engagement = z.object({ comments: z.number().int().min(0).optional(), score: z.number().int().optional() }).strict();
export type Engagement = z.infer<typeof Engagement>;

export const PostSchema = z.object({
  id: z.string().regex(POST_ID_RE),
  projectId: z.string().min(1).max(200),
  source: z.string().min(1).max(40),
  externalId: z.string().min(1).max(200),
  url: z.url().max(2000),
  urlHash: z.string().min(1),
  textHash: z.string().min(1),
  nearHash: z.string().regex(/^[0-9a-f]{16}$/),
  kind: PostKind,
  community: z.string().max(120).optional(),
  engagement: Engagement.optional(),
  title: z.string().max(300),
  language: z.string().min(2).max(20),
  region: z.string().max(40).optional(),
  threadType: z.enum(["thread", "comment"]),
  postedAt: iso.optional(),
  ageBasis: AgeBasis,
  firstSeenAt: iso,
  ledgerSourceId: z.string().regex(/^src_[a-z0-9]{20}$/).optional(),
}).strict();
export type Post = z.infer<typeof PostSchema>;

export const SignalLabel = z.enum(["request", "complaint", "switching", "question", "other"]);
export const IntentStrength = z.enum(["high", "medium", "low", "none"]);
export const SignalSchema = z.object({
  projectId: z.string().min(1).max(200),
  postId: z.string().regex(POST_ID_RE),
  label: SignalLabel,
  intentStrength: IntentStrength,
  fit: z.boolean(),
  reason: z.string().max(200),
  model: z.string().max(200),
  cacheKey: z.string().min(1),
  evidenceId: z.string().regex(/^ev_[a-z0-9]{20}$/).optional(),
}).strict();
export type Signal = z.infer<typeof SignalSchema>;

const sha1 = (s: string): string => createHash("sha1").update(s).digest("hex");
export const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");

/** Reddit host variants fold to www; query, fragment and a trailing slash are dropped. */
export function canonicalUrl(raw: string): string {
  const u = new URL(raw);
  let host = u.hostname.toLowerCase();
  if (/^(old|np|m|new|i)\.reddit\.com$/.test(host) || host === "reddit.com") host = "www.reddit.com";
  const path = u.pathname.replace(/\/+$/, "");
  return `${u.protocol}//${host}${path}`;
}

/** Reddit threads: the base36 id after /comments/. Everything else: a hash of the canonical url. */
export function externalIdOf(_source: string, url: string): string {
  const m = /\/comments\/([a-z0-9]+)/i.exec(url);
  return m ? m[1].toLowerCase() : sha1(canonicalUrl(url));
}

/** The classifier's typed answer (S01). `reason` comes first so the model writes it before the label. */
export const ClassifierOutputSchema = z.object({
  reason: z.string().max(200),
  label: SignalLabel,
  intentStrength: IntentStrength,
  fit: z.boolean(),
  quote: z.string().max(300),
}).strict();
export type ClassifierOutput = z.infer<typeof ClassifierOutputSchema>;
