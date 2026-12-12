import { connection } from "next/server";
import { FinishSetupBanner } from "./FinishSetupBanner";

/**
 * Reads DEPLOY_ENV per request (never at build time). The first-run gateway only works in development (fixed dev session,
 * no real auth yet), so elsewhere the banner is not mounted and the browser never asks.
 */
export async function FinishSetupLoader() {
  await connection();
  return process.env.DEPLOY_ENV === "development" ? <FinishSetupBanner /> : null;
}
