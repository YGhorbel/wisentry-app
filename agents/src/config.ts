/** Server settings read from environment variables. Throws on anything missing; never echoes values. */
export type AgentsConfig = { databaseUrl: string; internalToken: string };

const MIN_TOKEN_LENGTH = 24;

export function readAgentsConfig(env: Record<string, string | undefined>): AgentsConfig {
  const get = (k: string) => env[k]?.trim() ?? "";
  const missing = ["DATABASE_URL", "MASTRA_INTERNAL_TOKEN"].filter((k) => !get(k));
  if (missing.length > 0) throw new Error(`Agents config is missing: ${missing.join(", ")}`);
  if (get("MASTRA_INTERNAL_TOKEN").length < MIN_TOKEN_LENGTH) {
    throw new Error(`MASTRA_INTERNAL_TOKEN must be at least ${MIN_TOKEN_LENGTH} characters`);
  }
  return { databaseUrl: get("DATABASE_URL"), internalToken: get("MASTRA_INTERNAL_TOKEN") };
}
