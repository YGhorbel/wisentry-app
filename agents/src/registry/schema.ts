import { z } from "zod";

/**
 * H6 (ADR D2, issue #158): one entry shape for everything the agents can call or read: Studio plugins, Listener and feed sources, answer
 * engines, agent tools and, listed for review only, MCP servers. `widget` is reserved for the generative-UI work (founder, 2026-11-18): it
 * is defined here, and no entry uses it yet.
 *
 * `terms` is the visibility vocabulary (`visibility/engines.ts`), so there is one terms vocabulary, not two. `envNames` holds variable
 * names only, never their values. `hosts` (additive to D2) lists the hostnames an entry calls, so the boot assert can refuse banned ones.
 */
export const REGISTRY_KINDS = ["plugin", "source", "answer_engine", "agent_tool", "mcp_server", "widget"] as const;
export const RISKS = ["read_public", "read_founder_data", "read_untrusted_text", "paid_call", "write_external", "code_exec"] as const;
export const TERMS = ["ok", "internal_test_only", "needs_review", "blocked"] as const;
export const RUN_TYPES = ["dev", "internal_test", "customer"] as const;

export type RegistryKind = (typeof REGISTRY_KINDS)[number];
export type Risk = (typeof RISKS)[number];
export type RegistryTerms = (typeof TERMS)[number];
export type RegistryRunType = (typeof RUN_TYPES)[number];
export type Env = Record<string, string | undefined>;
export type Enabled = (env: Env) => boolean;

const ENV_NAME = /^[A-Z][A-Z0-9_]{1,63}$/;
const HOSTNAME = /^(?=.{3,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const usd = z.number().finite().min(0);

export const RegistryEntrySchema = z.object({
  /** Stable and additive, like reason ids: an id is never reused for something else. */
  id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_-]{0,63}$/),
  kind: z.enum(REGISTRY_KINDS),
  name: z.string().min(1).max(80),
  description: z.string().min(1).max(1000),
  risk: z.array(z.enum(RISKS)),
  terms: z.enum(TERMS),
  /** YYYY-MM-DD of the terms check; required when terms is "ok" (checked by the boot assert). */
  termsCheckedOn: z.iso.date().optional(),
  envNames: z.array(z.string().regex(ENV_NAME, "an env name, never a value")),
  hosts: z.array(z.string().regex(HOSTNAME, "a lowercase hostname")),
  price: z.object({ typicalUsd: usd, worstUsd: usd }).optional(),
  freshness: z.string().min(1).max(40).optional(),
  access: z.enum(["read", "write"]),
  runTypes: z.array(z.enum(RUN_TYPES)),
  note: z.string().max(300).optional(),
  /** Never throws; only a boolean leaves (wrap with `safeEnabled`). */
  enabled: z.custom<Enabled>((v) => typeof v === "function", "enabled must be a function"),
}).strict();
export type RegistryEntry = z.infer<typeof RegistryEntrySchema>;

/** Wraps an `enabled` check so it never throws and returns true only for a real `true` (not a truthy value, not a promise). */
export function safeEnabled(fn: Enabled): Enabled {
  return (env) => { try { return fn(env) === true; } catch { return false; } };
}

/** The run types a terms word allows, as `runnableTargets` applies them: needs_review runs only in internal tests (behind a flag). */
export function runTypesFor(terms: RegistryTerms): RegistryRunType[] {
  if (terms === "ok") return ["dev", "internal_test", "customer"];
  if (terms === "blocked") return [];
  return ["dev", "internal_test"];
}
