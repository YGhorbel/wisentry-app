import { z } from "zod";
import type { Sourced } from "./source/types";

/**
 * Persona cards (UI11). SAMPLE data only: archetypes, not real people. No quotes, customers or stats are invented;
 * the quote slot holds a [PLACEHOLDER] until verified evidence from the ledger fills it.
 */
export const PersonaSchema = z.object({
  id: z.string().min(1),
  /** An archetype label, never a person's name. */
  archetype: z.string().min(1),
  summary: z.string().min(1),
  goals: z.array(z.string().min(1)).max(4),
  frustrations: z.array(z.string().min(1)).max(4),
  /** Real quote text once evidence exists; null shows the placeholder. */
  quote: z.string().min(1).nullable(),
  /** Question to open in Studio. */
  studioPrompt: z.string().min(1),
});
export const PersonaListSchema = z.object({ personas: z.array(PersonaSchema) });
export type Persona = z.infer<typeof PersonaSchema>;
export type PersonaList = z.infer<typeof PersonaListSchema>;

export const PERSONA_QUOTE_PLACEHOLDER = "[PLACEHOLDER: real quote from verified evidence]";

export const SAMPLE_PERSONAS: PersonaList = {
  personas: [
    {
      id: "persona_sample_1",
      archetype: "The careful first-time buyer",
      summary: "Reads reviews and comparisons before trying anything new in the category.",
      goals: ["Avoid a bad first purchase", "Find a trusted comparison"],
      frustrations: ["Unclear what is different between options", "Too many sponsored results"],
      quote: null,
      studioPrompt: "What does the careful first-time buyer ask before choosing?",
    },
    {
      id: "persona_sample_2",
      archetype: "The loyal switcher",
      summary: "Happy with a current brand but open to moving when a clear reason appears.",
      goals: ["Get the same result for less effort", "Switch without losing history"],
      frustrations: ["Switching costs", "Claims that cannot be checked"],
      quote: null,
      studioPrompt: "What makes the loyal switcher leave a brand?",
    },
    {
      id: "persona_sample_3",
      archetype: "The research-heavy skeptic",
      summary: "Checks sources and forums, and trusts proof over marketing language.",
      goals: ["See evidence behind each claim"],
      frustrations: ["Vague promises", "Reviews that look staged"],
      quote: null,
      studioPrompt: "What proof does the research-heavy skeptic look for?",
    },
  ],
};

export const SAMPLE_PERSONAS_AS_OF = "2026-11-17T08:00:00.000Z";

export function samplePersonas(): Sourced<PersonaList> {
  return { status: "ok", mode: "sample", isSample: true, asOf: SAMPLE_PERSONAS_AS_OF, data: SAMPLE_PERSONAS };
}

export function studioHref(prompt: string): string {
  return `/studio?q=${encodeURIComponent(prompt)}`;
}
