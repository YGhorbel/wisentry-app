"use client";

import Link from "next/link";
import {
  PERSONA_QUOTE_PLACEHOLDER,
  samplePersonas,
  studioHref,
  type PersonaList,
} from "@/lib/dashboard/personas";
import type { Sourced } from "@/lib/dashboard/source/types";
import { SourcedState } from "./sourced-state";

type Props = {
  /** Defaults to the sample personas. */
  value?: Sourced<PersonaList>;
};

/** Board widget: illustrative audience personas. Reference content, read not asked; each card links to Studio. */
export function PersonaCardsWidget({ value }: Props) {
  const source = value ?? samplePersonas();
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col gap-2 overflow-auto text-sm">
      <SourcedState value={source}>
        {(data) => (
          <ul className="flex min-w-0 flex-col gap-3">
            {data.personas.map((p) => (
              <li key={p.id} className="flex min-w-0 flex-col gap-1 rounded-md border border-(--app-divider) p-3">
                <span className="break-words font-medium">{p.archetype}</span>
                <span className="break-words text-xs text-(--app-text-muted)">{p.summary}</span>
                {p.goals.length > 0 ? (
                  <span className="break-words text-xs">
                    <span className="font-medium">Wants: </span>
                    {p.goals.join("; ")}
                  </span>
                ) : null}
                {p.frustrations.length > 0 ? (
                  <span className="break-words text-xs">
                    <span className="font-medium">Struggles with: </span>
                    {p.frustrations.join("; ")}
                  </span>
                ) : null}
                <span className="break-words text-xs italic text-(--app-text-muted)">{p.quote ?? PERSONA_QUOTE_PLACEHOLDER}</span>
                <Link href={studioHref(p.studioPrompt)} className="text-xs font-medium text-(--app-link) hover:underline">
                  Ask in Studio
                </Link>
              </li>
            ))}
          </ul>
        )}
      </SourcedState>
    </div>
  );
}
