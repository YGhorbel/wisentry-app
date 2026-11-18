import { getAccessToken, type GscConfig, type GscTransport } from "./auth";
import { listSites } from "./client";

/** Properties the service account may read: every entry except those where it is only an unverified user. Throws only on a Google failure (message holds no body). */
export async function listAccessibleProperties(config: Extract<GscConfig, { configured: true }>, transport: GscTransport): Promise<string[]> {
  const token = await getAccessToken(config.key, transport);
  return (await listSites(transport, token)).filter((s) => s.permissionLevel !== "siteUnverifiedUser").map((s) => s.siteUrl);
}
