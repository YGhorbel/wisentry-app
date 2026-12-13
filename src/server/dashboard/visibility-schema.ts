import { z } from "zod";

/** What the agents server returns for GET /visibility/settings. Validated here; a wrong shape is "bad_data", never rendered. */
const Origin = z.enum(["brief", "user", "suggested"]);
export const SettingsReply = z.object({
  settings: z.object({
    engines: z.array(z.string()), cadence: z.enum(["daily", "weekly"]), timezone: z.string(), paused: z.boolean(),
    maxUsdRun: z.number(), maxUsdMonth: z.number(), seededBriefVersion: z.number().nullable(),
    crawlPageCap: z.number().int().nullable().optional(), // Q5; an older agents server leaves it out
  }),
  entities: z.array(z.object({ id: z.string(), kind: z.enum(["brand", "competitor"]), name: z.string(), domains: z.array(z.string()), aliases: z.array(z.string()), entityKey: z.string(), source: Origin, enabled: z.boolean() })),
  prompts: z.array(z.object({ id: z.string(), text: z.string(), tags: z.array(z.string()), systemTags: z.array(z.string()), source: Origin, enabled: z.boolean() })),
});
export type SettingsReply = z.infer<typeof SettingsReply>;

/** GET /visibility/rollups: daily counts plus what they refer to. Used by the pure metric code in src/lib/dashboard/source/compute.ts. */
const Count = z.number().int().min(0);
export const RollupsReply = z.object({
  today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  engines: z.array(z.string()),
  lastRunAt: z.string().nullable(),
  entities: z.array(z.object({ id: z.string(), kind: z.enum(["brand", "competitor"]), name: z.string(), domains: z.array(z.string()), enabled: z.boolean() })),
  prompts: z.array(z.object({ id: z.string(), text: z.string(), tags: z.array(z.string()), enabled: z.boolean() })),
  cells: z.array(z.object({
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), engineId: z.string(), promptId: z.string(), entityId: z.string(),
    answers: Count, mentioned: Count, positionSum: Count, positioned: Count, positive: Count, neutral: Count, mixed: Count, negative: Count,
  })),
});

/** GET /visibility/answers: recent answers with the brand's verdict (null when unjudged). */
export const AnswersReply = z.object({
  answers: z.array(z.object({
    id: z.string(), promptId: z.string(), promptText: z.string(), engineId: z.string(), askedAt: z.string(), text: z.string(),
    /** "stub-1" marks the dev stub. Optional so an older agents server still parses. */
    modelVersion: z.string().max(80).optional(),
    // `url` is optional so an older agents server still parses; the card links it only when it is http or https (H34b).
    citations: z.array(z.object({ title: z.string(), domain: z.string(), url: z.string().optional() })),
    brandVerdict: z.enum(["positive", "neutral", "negative", "mixed", "other_meaning", "other_company", "no_info"]).nullable(),
  })),
});

/** GET /visibility/citations, /visibility/gaps and /visibility/searches (V3-a to V3-c). Counted from stored answers; no answer text. */
const DayStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Cat = z.enum(["brand", "competitor", "social", "institutional", "reviews", "other"]);
const Win = z.object({ from: DayStr, to: DayStr, days: z.number().int() });
export const CitationsReply = z.object({
  today: DayStr, lastRunAt: z.string().nullable(), window: Win,
  answers: Count, answersWithCitations: Count, total: Count,
  domains: z.array(z.object({ domain: z.string(), count: Count, share: z.number(), category: Cat, changePercent: z.number().nullable(), exampleTitle: z.string().optional() })),
  urls: z.array(z.object({ url: z.string(), title: z.string(), domain: z.string(), count: Count, category: Cat, promptCount: Count, avgPosition: z.number(), isNew: z.boolean() })),
  categories: z.array(z.object({ key: Cat, count: Count, share: z.number() })),
  byDay: z.array(z.object({ day: DayStr, count: Count })),
  byDayCategory: z.array(z.object({ day: DayStr, counts: z.record(Cat, Count) })),
});
export const GapsReply = z.object({
  today: DayStr, lastRunAt: z.string().nullable(),
  contentGaps: z.array(z.object({ id: z.string(), value: z.string(), competitorCitationCount: Count, brandCitationCount: Count, uniqueCompetitors: Count, brandAbsent: z.boolean() })),
  whatsChanged: z.object({
    newUrls: z.array(z.object({ url: z.string(), domain: z.string(), count: Count, promptCount: Count, category: Cat })),
    droppedUrls: z.array(z.object({ url: z.string(), domain: z.string(), previousCount: Count, currentCount: Count, category: Cat })),
    newDomains: z.array(z.object({ domain: z.string(), count: Count, category: Cat })),
    droppedDomains: z.array(z.object({ domain: z.string(), previousCount: Count, category: Cat })),
  }),
});
const Word = z.object({ word: z.string(), count: Count, sharePct: z.number(), isStop: z.boolean() });
export const SearchesReply = z.object({
  today: DayStr, lastRunAt: z.string().nullable(),
  stats: z.object({ totalRuns: Count, fanoutRuns: Count, avgQueriesPerFanoutRun: z.number(), byModel: z.array(z.object({ model: z.string(), engineId: z.string(), fanoutRuns: Count, unknown: Count })) }),
  prompts: z.array(z.object({ id: z.string(), text: z.string(), queries: Count, avg: z.number(), fanoutRuns: Count, variations: z.array(z.object({ query: z.string(), count: Count })) })),
  topQueries: z.array(z.object({ query: z.string(), prompts: Count, runs: Count, promptRefs: z.array(z.object({ promptId: z.string(), promptValue: z.string(), runs: Count })) })),
  terms: z.array(z.object({ term: z.string(), count: Count })),
  wordChanges: z.object({ added: z.array(Word), preserved: z.array(Word), dropped: z.array(Word) }),
});

/** GET /visibility/won-lost (#177): per tracked question, won or lost, what changed, and the latest API answer as evidence. */
const Names = z.array(z.string().max(200)).max(50);
export const WonLostReply = z.object({
  today: DayStr, lastRunAt: z.string().nullable(), window: Win,
  rows: z.array(z.object({
    promptId: z.string(), promptText: z.string(), engineId: z.string(), outcome: z.enum(["won", "lost", "none"]), brandNamed: z.boolean(),
    brandChange: z.enum(["started", "stopped", "same", "first"]),
    competitorsNamed: Names, competitorsStarted: Names, competitorsStopped: Names,
    evidence: z.object({
      answerId: z.string(), askedAt: z.string(), surface: z.literal("api"), snippet: z.string().max(400),
      citations: z.array(z.object({ url: z.string(), title: z.string(), domain: z.string() })).max(20),
    }),
    previous: z.object({ answerId: z.string(), askedAt: z.string() }).nullable(),
  })).max(200),
  totals: z.object({ questions: Count, won: Count, lost: Count, none: Count, brandStarted: Count, brandStopped: Count }),
});
