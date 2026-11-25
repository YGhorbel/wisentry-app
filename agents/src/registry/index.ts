import { readFileSync } from "node:fs";
import { FEED_MANIFEST, feedRefusal, isBannedHost, type FeedEntry } from "../feeds/manifest";
import { createInsightTools, type InsightTools } from "../insights/tools";
import type { InsightReadDeps } from "../insights/search";
import { linkupKeyFromEnv } from "../linkup/client";
import { DEFAULT_PRICES } from "../linkup/prices";
import { LINKUP_TYPES, linkupWanted } from "../listener/real";
import { g1RunsDir } from "../listener/sources/replay";
import { listPlugins, PLUGIN_IDS, type PluginId } from "../studio/lists";
import { findEngine } from "../visibility/engines";
import { buildTargets, type AnswerTarget } from "../visibility/targets";
import { createRequestCapabilityTool, type RequestCapabilityDeps } from "../chat/request-capability";
import { adLibraryEntries } from "./adlib";
import { RegistryEntrySchema, runTypesFor, safeEnabled, type Env, type RegistryEntry, type RegistryTerms, type Risk } from "./schema";
import { assertClassPacks, peopleDataRefusal } from "./classes/assert";
import { packList } from "./classes";
import type { ClassPack } from "./classes/schema";
import { visualiseToolEntry, widgetEntries, widgetRefusal } from "./widgets";
import { decisionLogEntry } from "./chat-memory";

export { RegistryEntrySchema, safeEnabled, type RegistryEntry } from "./schema";
export { BACKFILL_CLASS, CLASS_PACKS, classOrNull, entriesFor, packList } from "./classes";

/**
 * H6 (ADR D2): the registry is built from what exists, not typed twice. Live facts (terms, price, configured or not) come from the feed
 * manifest, `buildTargets`, the Studio plugin loaders and the insight tools; this file adds what they do not know: risk, env names and
 * hosts. `tests/registry-coverage.test.ts` fails when the code has a tool or adapter that is not listed here.
 * Nothing here calls the network, reads a key's value into an entry or runs a tool.
 */
type Opts = { feeds?: FeedEntry[]; readFile?: (path: string) => string };
type Meta = Pick<RegistryEntry, "risk" | "envNames" | "hosts"> & Partial<Pick<RegistryEntry, "price" | "freshness" | "note" | "termsCheckedOn">>;

const noFetch = (() => Promise.reject(new Error("the registry never calls an engine"))) as unknown as typeof fetch;
const LINKUP_HOSTS = ["api.linkup.so"];
const LINKUP_PRICE = { typicalUsd: DEFAULT_PRICES.search_standard, worstUsd: Math.max(...Object.values(DEFAULT_PRICES)) };
/** A paid entry never runs in a dev run (dev runs cost nothing: the visibility stub, the replay source). */
const runTypes = (terms: RegistryTerms, risk: Risk[]) => runTypesFor(terms).filter((r) => r !== "dev" || !risk.includes("paid_call"));

const entry = (e: Omit<RegistryEntry, "access" | "runTypes" | "enabled"> & { runTypes?: RegistryEntry["runTypes"]; enabled: (env: Env) => boolean }): RegistryEntry =>
  ({ access: "read", ...e, runTypes: e.runTypes ?? runTypes(e.terms, e.risk), enabled: safeEnabled(e.enabled) });

// ---- Studio plugins (studio/lists.ts) ----
const PLUGIN_META: Record<PluginId, Meta> = {
  gsc: { risk: ["read_founder_data"], envNames: ["GSC_KEY_FILE"], hosts: ["oauth2.googleapis.com", "www.googleapis.com", "searchconsole.googleapis.com"], freshness: "28d window" },
  bing: { risk: ["read_founder_data"], envNames: ["BING_WEBMASTER_KEY"], hosts: ["ssl.bing.com"] },
  ga4: { risk: ["read_founder_data"], envNames: ["GA4_KEY_FILE", "GA4_PROPERTY_ID"], hosts: ["oauth2.googleapis.com", "analyticsdata.googleapis.com"] },
  linkup: { risk: ["read_public", "read_untrusted_text", "paid_call"], envNames: ["LINKUP_API_KEY"], hosts: LINKUP_HOSTS, price: LINKUP_PRICE },
};
/**
 * H24: the founder signed off GSC and GA4 himself on 2026-11-18 (Telegram msg 374), in place of the arch review a self-marked ok needs.
 * H32b: the conditions live in docs/agents-system/terms-conditions.md; the note is one line pointing there.
 * H34a: the founder approved Bing and Linkup for pre-launch internal use on 2026-11-19 (internal_test_only, undated: never ok until the advisor review).
 */
const signedOff = (anchor: "gsc" | "ga4") => `Founder sign-off 2026-11-18; conditions: docs/agents-system/terms-conditions.md#${anchor}`;
const PRELAUNCH = "pre-launch internal use, founder approval 2026-11-19; terms review with advisor before launch";
const PLUGIN_TERMS: Partial<Record<PluginId, Pick<RegistryEntry, "terms" | "termsCheckedOn" | "note">>> = {
  gsc: { terms: "ok", termsCheckedOn: "2026-11-18", note: signedOff("gsc") },
  ga4: { terms: "ok", termsCheckedOn: "2026-11-18", note: signedOff("ga4") },
  bing: { terms: "internal_test_only", note: `${PRELAUNCH}; own-site data only until founder reads in-product API terms` },
  linkup: { terms: "internal_test_only", note: PRELAUNCH },
};
const UNCHECKED = { terms: "needs_review", note: "terms of the provider not yet checked and dated" } as const;

function plugins(readFile: (path: string) => string): RegistryEntry[] {
  const rows = listPlugins({}, readFile);
  return PLUGIN_IDS.map((id) => {
    const row = rows.find((r) => r.id === id)!;
    return entry({ id, kind: "plugin", name: row.name, description: row.description, ...PLUGIN_META[id], ...(PLUGIN_TERMS[id] ?? UNCHECKED), classes: "all",
      enabled: (env) => listPlugins(env, readFile).find((r) => r.id === id)?.status === "configured" });
  });
}

// ---- Listener sources (listener/sources) and feeds (feeds/manifest.ts) ----
function sources(feeds: FeedEntry[]): RegistryEntry[] {
  const replay = entry({ id: "replay", kind: "source", name: "Replay of recorded runs", description: "Reads posts saved by earlier internal runs from local files.",
    risk: ["read_untrusted_text"], terms: "internal_test_only", envNames: ["LISTENER_REPLAY_DIR"], hosts: [], classes: "all",
    enabled: (env) => !!env.LISTENER_REPLAY_DIR?.trim() && !!g1RunsDir(env) });
  const linkup = LINKUP_TYPES.map((type) => entry({ id: `linkup:${type}`, kind: "source", name: `Linkup ${type} search`,
    description: `Linkup search and fetch over the ${type} domains of the committed allow-list.`,
    risk: ["read_public", "read_untrusted_text", "paid_call"], terms: "internal_test_only", envNames: ["LINKUP_API_KEY", "LISTENER_SOURCES", "LISTENER_DOMAINS_FILE"],
    hosts: LINKUP_HOSTS, price: LINKUP_PRICE, freshness: "14d window", classes: "all", note: "per-site terms and rule R5 stay open for every allow-list entry",
    enabled: (env) => linkupWanted(env) && !!linkupKeyFromEnv(env) }));
  const termsOf = { cleared: "ok", pending: "needs_review", blocked: "blocked" } as const;
  const feedEntries = feeds.map((f) => entry({ id: `feed:${f.id}`, kind: "source", name: f.id, description: f.note?.slice(0, 1000) || "RSS or Atom feed.",
    risk: ["read_public", "read_untrusted_text"], terms: termsOf[f.termsStatus], ...(f.termsCheckedOn ? { termsCheckedOn: f.termsCheckedOn } : {}),
    // "all": a feed still reaches a class only through that pack's allow list.
    envNames: [], hosts: [new URL(f.url).hostname.toLowerCase().replace(/^www\./, "")], classes: "all", enabled: () => feedRefusal(f) === undefined }));
  const adlib = adLibraryEntries().map((e) => entry({ kind: "source", ...e }));
  return [replay, ...linkup, ...feedEntries, ...adlib];
}

// ---- Answer engines (visibility/targets.ts) ----
const ENGINE_META: Record<string, Meta & { name?: string; description?: string }> = {
  stub: { name: "Stub engine (dev)", risk: [], envNames: [], hosts: [], termsCheckedOn: "2026-11-18", note: "fixed fake answers, dev runs only; no outside service (checked when H6 was built)" },
  openai: { risk: ["read_untrusted_text", "paid_call"], envNames: ["OPENAI_API_KEY", "VIS_MODEL_OPENAI", "VIS_PRICE_OPENAI_USD", "VIS_WORST_OPENAI_USD"], hosts: ["api.openai.com"], note: PRELAUNCH },
  anthropic: { risk: ["read_untrusted_text", "paid_call"], envNames: ["ANTHROPIC_API_KEY", "VIS_MODEL_ANTHROPIC", "VIS_PRICE_ANTHROPIC_USD", "VIS_WORST_ANTHROPIC_USD"], hosts: ["api.anthropic.com"], note: PRELAUNCH },
  gemini: { risk: ["read_untrusted_text", "paid_call"], envNames: ["GOOGLE_GENERATIVE_AI_API_KEY", "VIS_MODEL_GEMINI", "VIS_PRICE_GEMINI_USD", "VIS_WORST_GEMINI_USD"], hosts: ["generativelanguage.googleapis.com"],
    note: "blocked: Grounding with Google Search terms forbid caching or analysing grounded results (#170, read 2026-11-18)" },
  perplexity: { risk: ["read_untrusted_text", "paid_call"], envNames: ["PERPLEXITY_API_KEY", "VIS_MODEL_PERPLEXITY", "VIS_PRICE_PERPLEXITY_USD", "VIS_WORST_PERPLEXITY_USD"], hosts: ["api.perplexity.ai"], note: PRELAUNCH },
  "gemini-ungrounded": { name: "Gemini (test engine, no web search)", description: "Asks Gemini the project's prompts without web search and reads the answer only; it returns no sources.",
    risk: ["read_untrusted_text"], hosts: ["generativelanguage.googleapis.com"],
    envNames: ["GOOGLE_GENERATIVE_AI_API_KEY", "VIS_MODEL_GEMINI_UNGROUNDED", "VIS_PRICE_GEMINI_UNGROUNDED_USD", "VIS_WORST_GEMINI_UNGROUNDED_USD", "DEPLOY_ENV", "FREE_MODE_ALLOW_TRAINING_PROVIDERS"],
    note: "Gemini free tier, no Google Search grounding, no citations; the free tier trains on prompts, so DEPLOY_ENV=development with the training opt-in only (#136, #170)" },
  "ai-overview-scrape": { risk: ["read_public", "read_untrusted_text"], envNames: [], hosts: ["google.com"], note: "scraping vendor, never asked until a terms check" },
  "chatgpt-ui-scrape": { risk: ["read_public", "read_untrusted_text"], envNames: [], hosts: ["chatgpt.com"], note: "scraping, never asked until a terms check" },
};
function engines(): RegistryEntry[] {
  const targets = buildTargets({}, noFetch);
  const isOn = (id: string) => (env: Env) => {
    if (id === "stub") return env.DEPLOY_ENV !== "production"; // runnableTargets: the stub answers dev runs outside production
    const t = buildTargets(env, noFetch).find((x) => x.id === id);
    return !!t && t.terms !== "blocked" && t.configured;
  };
  const runsOf = (t: AnswerTarget, risk: Risk[]) => (t.id === "stub" ? (["dev"] as const) : t.surface === "scraped" ? [] : runTypes(t.terms, risk).filter((r) => r !== "dev"));
  return targets.flatMap((t) => {
    const m = ENGINE_META[t.id];
    if (!m) return []; // undeclared: tests/registry-coverage.test.ts names it
    const { name, description, ...meta } = m;
    const label = findEngine(t.engineId)?.label ?? t.engineId;
    return [entry({ id: t.id, kind: "answer_engine", name: name ?? `${label} (${t.surface === "api" ? "official API" : "scraped"})`,
      description: description ?? `Asks ${label} the project's prompts and reads the answer and its citations.`, terms: t.terms, ...meta,
      price: t.price, freshness: t.cadence, classes: "all", runTypes: [...runsOf(t, meta.risk)], enabled: isOn(t.id) })];
  });
}

// ---- Agent tools (insights/tools.ts) ----
const TOOL_META: Record<keyof InsightTools, Pick<RegistryEntry, "risk">> = {
  searchEvidence: { risk: ["read_founder_data", "read_untrusted_text"] },
  getSignals: { risk: ["read_founder_data"] },
  getBrief: { risk: ["read_founder_data"] },
};
function agentTools(): RegistryEntry[] {
  // Built only to read each tool's id and description: the tools are never executed here, so the stores are not needed.
  const tools = createInsightTools({} as InsightReadDeps);
  return (Object.keys(TOOL_META) as (keyof InsightTools)[]).map((k) => entry({ id: tools[k].id, kind: "agent_tool", name: tools[k].id,
    description: tools[k].description.slice(0, 1000), terms: "ok", termsCheckedOn: "2026-11-18", envNames: [], hosts: [], classes: "all", ...TOOL_META[k],
    note: "reads this project's own store; no outside service (checked when H6 was built)", enabled: () => true }));
}

// ---- Chat tools (chat/) ----
/** Founder chat step 7: the one write entry. It opens an inbox item in our own store after the founder approves; dev deploys only for now. */
function chatToolEntries(): RegistryEntry[] {
  // Built only to read the id and description: never executed here, so the stores are not needed.
  const tool = createRequestCapabilityTool({} as RequestCapabilityDeps);
  return [{ ...entry({ id: tool.id, kind: "agent_tool", name: tool.id, description: tool.description.slice(0, 1000), runTypes: ["dev"],
    risk: ["read_founder_data"], terms: "ok", termsCheckedOn: "2026-11-25", envNames: [], hosts: [], classes: "all",
    note: "writes one capability_request inbox item in this project's own store, after the founder approves; no outside service",
    enabled: (env) => env.DEPLOY_ENV?.trim() === "development" }), access: "write" }];
}

/**
 * Every entry, from what exists, plus the widgets mirrored from Next and the reserved `studio.visualise` tool (H26, both in `widgets.ts`).
 * MCP servers: none yet (an MCP server needs a founder yes, a guard entry and a terms review).
 */
export function buildRegistry(opts: Opts = {}): RegistryEntry[] {
  const readFile = opts.readFile ?? ((p: string) => readFileSync(p, "utf8"));
  return [...plugins(readFile), ...sources(opts.feeds ?? FEED_MANIFEST), ...engines(), ...agentTools(), ...chatToolEntries(), decisionLogEntry(), visualiseToolEntry(), ...widgetEntries()];
}

/**
 * Refuses the list at boot, as `assertBedrockOnly` does: a bad entry is a deploy mistake. Throws on the first problem, naming the entry id
 * only (never an env value). Refused: a shape error, a repeated id, write_external or code_exec, a banned host, ok terms without the date
 * of the check, an MCP server that is switched on, a widget the mirror does not hold (a showable one first, H26), and any entry with
 * read_people_data while brick 11 is blocked. Then the class packs (C1 of ADR #179, `classes/assert.ts`); pass `[]` to check entries only.
 */
export function assertRegistry(entries: RegistryEntry[], env: Env = process.env, packs: ClassPack[] = packList()): RegistryEntry[] {
  const seen = new Set<string>();
  for (const e of entries) {
    const parsed = RegistryEntrySchema.safeParse(e);
    if (!parsed.success) throw new Error(`registry entry "${String(e?.id)}" is malformed: ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}`);
    if (seen.has(e.id)) throw new Error(`registry entry "${e.id}" appears twice`);
    seen.add(e.id);
    for (const r of ["write_external", "code_exec"] as const) if (e.risk.includes(r)) throw new Error(`registry entry "${e.id}" has risk ${r}, which is never allowed`);
    for (const h of e.hosts) if (isBannedHost(`https://${h}/`)) throw new Error(`registry entry "${e.id}" calls a banned host (rule R5)`);
    if (e.terms === "ok" && !e.termsCheckedOn) throw new Error(`registry entry "${e.id}" has ok terms without termsCheckedOn`);
    if (e.kind === "mcp_server" && safeEnabled(e.enabled)(env)) throw new Error(`registry entry "${e.id}" is an mcp_server switched on: MCP servers are listed for review only`);
    const widget = widgetRefusal(e);
    if (widget) throw new Error(widget);
    const people = peopleDataRefusal(e);
    if (people) throw new Error(people);
  }
  assertClassPacks(entries, packs);
  return entries;
}

/** Builds and checks the registry; called once at server boot. */
export const loadRegistry = (env: Env = process.env, opts: Opts = {}): RegistryEntry[] => assertRegistry(buildRegistry(opts), env);
