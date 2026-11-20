import { hostFrom, slug } from "./names";

/**
 * The one place that decides a competitor's identity: its host (lowercased, no "www.") when it has one, else the slug of its name.
 * A bare string is a Brief competitor entry (a name or a URL); an object is a name with an optional domain. The seed, the add-entity
 * route and the report dossier all call this, so they agree on the key. It returns what the inline code returned before.
 */
export function competitorKey(input: { name: string; domain?: string } | string): string {
  if (typeof input === "string") return hostFrom(input) ?? slug(input);
  return (input.domain ? hostFrom(input.domain) : undefined) ?? slug(input.name);
}
