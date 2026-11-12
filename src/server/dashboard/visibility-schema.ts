import { z } from "zod";

/** What the agents server returns for GET /visibility/settings. Validated here; a wrong shape is "bad_data", never rendered. */
const Origin = z.enum(["brief", "user", "suggested"]);
export const SettingsReply = z.object({
  settings: z.object({
    engines: z.array(z.string()), cadence: z.enum(["daily", "weekly"]), timezone: z.string(), paused: z.boolean(),
    maxUsdRun: z.number(), maxUsdMonth: z.number(), seededBriefVersion: z.number().nullable(),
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
    citations: z.array(z.object({ title: z.string(), domain: z.string() })),
    brandVerdict: z.enum(["positive", "neutral", "negative", "mixed", "other_meaning", "other_company", "no_info"]).nullable(),
  })),
});
