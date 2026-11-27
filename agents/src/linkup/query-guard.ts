import { z } from "zod";

/**
 * H32b rule: never put customer-private data in a Linkup query. Linkup's terms (6.5) let it train on client data, including prompts,
 * and the questions on 4.2 and 6.5 are open with Linkup (docs/agents-system/terms-conditions.md#linkup).
 *
 * Every Linkup query is built here, from typed parts. Each part says where its text came from, and only public fields are allowed:
 * what the product already sends about the brand and its market, plus fixed wording from our own code. GSC or GA4 rows, uploaded logs
 * and memory items are private and have no field here, so a part from them is refused. The guard checks the label, not the text:
 * whoever adds a part labels it honestly. `SearchBody.q` accepts only a `LinkupQuery`, so a raw string fails the typecheck.
 */
export const PUBLIC_QUERY_FIELDS = ["brand", "domain", "category", "keyword", "community", "competitor", "prompt", "fixed"] as const;
export type PublicQueryField = (typeof PUBLIC_QUERY_FIELDS)[number];
export type QueryPart = { field: PublicQueryField; text: string };

declare const brand: unique symbol;
export type LinkupQuery = string & { readonly [brand]: "LinkupQuery" };

const PublicField = z.enum(PUBLIC_QUERY_FIELDS);

/** Thrown for a part whose field is not public, or for an empty query. Names the field only, never the text. */
export class PrivateQueryInput extends Error {
  constructor(field: string) {
    super(`linkup query refused: field "${field.slice(0, 40)}" is not a public input`);
    this.name = "PrivateQueryInput";
  }
}

export function linkupQuery(parts: readonly QueryPart[]): LinkupQuery {
  for (const p of parts) {
    if (!PublicField.safeParse(p?.field).success) throw new PrivateQueryInput(String(p?.field));
  }
  const q = parts.map((p) => String(p.text ?? "").trim()).filter(Boolean).join(" ");
  if (!q) throw new PrivateQueryInput("(empty)");
  return q as LinkupQuery;
}
