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
