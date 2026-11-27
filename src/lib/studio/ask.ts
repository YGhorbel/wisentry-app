/**
 * One contract for v0 and v1 (H26, #158 D8.2). An ask resolves to this selection and nothing else: a showable widget and an optional
 * range. No `projectId` (it comes from the trusted session), no title, data or layout (our `visualise()` fills the output).
 * The only part the Studio draws as a chart:
 * `{ type: "tool-visualise", toolCallId, state: "output-available", input: AskSelection, output: VisualiseResult }`.
 */
import { z } from "zod";
import { STUDIO_SHOWABLE } from "./showable";

export const AskSelectionSchema = z.strictObject({
  /** Registered and drawable only. */
  widgetId: z.enum(STUDIO_SHOWABLE),
  /** Days; `visualise()` defaults to 30. */
  range: z.union([z.literal(7), z.literal(30), z.literal(90)]).optional(),
});
export type AskSelection = z.infer<typeof AskSelectionSchema>;
