import { DEFAULT_OBJECTIVE, OBJECTIVES } from "../../onboarding/schema";
import { WIDGETS_DATA } from "../widgets-data";
import { QUOTE_ABOVE_USD_DEFAULT, WORKFLOW_IDS, type ClassPack } from "./schema";

/**
 * The registry ids (not widgets) a v1 pack may call: every entry of today's registry whose terms are not blocked. Listed by hand so any
 * widening shows in a PR diff; the golden test (tests/fixtures/classes/) fails when this list and the registry drift apart.
 * Left out on purpose: `ai-overview-scrape`, `chatgpt-ui-scrape` and `gemini` (terms blocked; gemini since H34a, #170). Feeds: none in the manifest yet; a cleared feed is
 * added here by its `feed:<id>` once someone decides which classes may read it.
 */
export const V1_ENTRIES = [
  "gsc", "bing", "ga4", "linkup",
  "replay", "linkup:forum", "linkup:community", "linkup:review", "linkup:news",
  "stub", "openai", "anthropic", "perplexity", "gemini-ungrounded",
  "searchEvidence", "getSignals", "getBrief", "request_capability", "studio.visualise",
] as const;

/**
 * Queue 6 (founder decision 2026-11-19): the ad-library sources, b2c only so the backfill stays a no-op. They are off in every env until a
 * live transport is wired (`ADLIB_LIVE_WIRED`). b2b and b2b2c do not get them: widening those packs is a reviewed founder call.
 */
export const ADLIB_ENTRIES = ["adlib:google", "adlib:meta", "adlib:microsoft"] as const;

/**
 * Founder chat (step 9): the planner's read-only tools over the project's own rows, no outside service. Every pack allows them: b2c keeps
 * the backfill a no-op (the Q13 test needs every registered dev entry in b2c), and b2b and b2b2c got them by founder decision 2026-11-25 (Q3 a).
 * Adding a tool here widens all three packs, so it is a founder call.
 */
export const CHAT_ENTRIES = ["decision_log"] as const;

/** The Studio chips every v1 pack shows: the three showable widgets (`STUDIO_SHOWABLE` in Next), whose intent ids equal the widget ids. */
export const V1_CHIPS = ["visibility", "share", "sentiment"] as const;

/** What every v1 pack shares: no people data, the founder caps ($1 a day, $5 a month), all objectives and workflows, every quote suspends. */
export const V1_RULES = {
  data: { peopleData: { on: false } },
  caps: { dayProjectUsd: 1, monthProjectUsd: 5 },
  plan: { objectives: [...OBJECTIVES], defaultObjective: DEFAULT_OBJECTIVE, workflows: [...WORKFLOW_IDS] },
  approvals: { quoteAboveUsd: QUOTE_ABOVE_USD_DEFAULT, newSource: "founder", classChange: "founder" },
} as const satisfies Pick<ClassPack, "data" | "caps" | "plan" | "approvals">;

/**
 * b2c, version 1: today's behaviour, so the silent backfill of existing projects to b2c (Q13) changes nothing. It shows every widget.
 * Traits: consumer app, e-commerce and local (Q3 order).
 */
export const B2C_PACK: ClassPack = {
  id: "b2c",
  version: 1,
  traits: ["consumer_app", "e_commerce", "local"],
  entries: { allow: [...V1_ENTRIES, ...ADLIB_ENTRIES, ...CHAT_ENTRIES] },
  widgets: { show: WIDGETS_DATA.map((w) => w.id), chips: [...V1_CHIPS] },
  ...V1_RULES,
  labels: { audienceNoun: "customers" },
};
