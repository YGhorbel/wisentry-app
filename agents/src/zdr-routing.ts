import { z } from "zod";

/**
 * OpenRouter provider routing that pins a free model to its zero-data-retention endpoint (founder approval, 2026-11-19; terms in issue #237).
 * Field names are OpenRouter's request-body `provider` preferences:
 *   https://openrouter.ai/docs/guides/routing/provider-selection (`only`, `allow_fallbacks`, `data_collection`, `zdr`)
 *   https://openrouter.ai/docs/guides/features/zdr (`provider.zdr: true` routes only to ZDR endpoints)
 * `only` holds the provider slug from the model's endpoints API (ling: tag `antdigital/fp8`, read 2026-11-19); `allow_fallbacks: false` stops
 * OpenRouter moving the request to any other provider, so a new non-ZDR endpoint for the same model is never used.
 * The OpenRouter AI SDK provider spreads `providerOptions.openrouter` into the request body, so `provider` lands there as is.
 * Every rule is required: a routing that allows fallbacks, data collection or non-ZDR endpoints is refused.
 */
export const zdrRoutingSchema = z.object({
  only: z.array(z.string().trim().min(1)).min(1),
  allow_fallbacks: z.literal(false),
  zdr: z.literal(true),
  data_collection: z.literal("deny"),
}).strict();
export type ZdrRouting = z.infer<typeof zdrRoutingSchema>;

export const ZDR_ROUTED: Record<string, ZdrRouting> = {
  // Ant Digital is the only endpoint for this model and is on OpenRouter's ZDR list (#237, findings 2 and 3).
  "openrouter/inclusionai/ling-3.2-flash:free": { only: ["antdigital"], allow_fallbacks: false, zdr: true, data_collection: "deny" },
};

/** The routing for an id, or undefined when it has none. A routing that breaks any rule throws: it is a bug, never a silent downgrade. */
export function zdrRoutingFor(id: string, routed: Record<string, ZdrRouting> = ZDR_ROUTED): ZdrRouting | undefined {
  if (!Object.hasOwn(routed, id)) return undefined;
  const r = zdrRoutingSchema.safeParse(routed[id]);
  if (!r.success) throw new Error(`ZDR routing for "${id}" is invalid (src/zdr-routing.ts): it must set only, allow_fallbacks false, zdr true and data_collection deny`);
  return r.data;
}

type CallOptions = { providerOptions?: Record<string, Record<string, unknown> | undefined> } & Record<string, unknown>;

/** Call options with `providerOptions.openrouter.provider` set to the routing. A caller's own `provider` is replaced; every other option is kept. */
export function withRoutingOptions<O>(options: O, routing: ZdrRouting): O {
  const o = (options ?? {}) as CallOptions;
  const po = o.providerOptions ?? {};
  return { ...o, providerOptions: { ...po, openrouter: { ...(po.openrouter ?? {}), provider: routing } } } as O;
}

/**
 * The model with its ZDR routing added to every doGenerate and doStream call, or the model itself when the id has no routing.
 * A Proxy keeps the class (Mastra checks `instanceof ModelRouterLanguageModel`), getters and private fields; methods run against the real model.
 */
export function withZdrRouting<M extends object>(id: string, model: M): M {
  const routing = zdrRoutingFor(id);
  if (!routing) return model;
  return new Proxy(model, {
    get(target, prop) {
      const v = Reflect.get(target, prop, target) as unknown;
      if (typeof v !== "function") return v;
      const fn = v as (...a: unknown[]) => unknown;
      if (prop === "doGenerate" || prop === "doStream") return (o: unknown, ...rest: unknown[]) => fn.call(target, withRoutingOptions(o, routing), ...rest);
      return fn.bind(target);
    },
  });
}
