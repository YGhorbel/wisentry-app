import { loadServiceKey, type GscKey } from "../../seo/gsc/auth";

/** Read-only Analytics scope. Nothing here can change the property. */
export const GA4_SCOPE = "https://www.googleapis.com/auth/analytics.readonly";
export const GA4_KEY_ENV = "GA4_KEY_FILE";
export const GA4_PROPERTY_ENV = "GA4_PROPERTY_ID";

export type Ga4Config = { configured: true; key: GscKey; propertyId: string } | { configured: false; reason: string };

/** Never throws and never echoes the key file, its path or its content. The property id is the numeric GA4 property id. */
export function loadGa4Config(env: Record<string, string | undefined>, readFile: (path: string) => string): Ga4Config {
  const k = loadServiceKey(GA4_KEY_ENV, env, readFile);
  if (!k.configured) return k;
  const propertyId = env[GA4_PROPERTY_ENV]?.trim();
  if (!propertyId) return { configured: false, reason: `${GA4_PROPERTY_ENV} is not set` };
  if (!/^\d{1,20}$/.test(propertyId)) return { configured: false, reason: `${GA4_PROPERTY_ENV} is not a numeric property id` };
  return { configured: true, key: k.key, propertyId };
}
