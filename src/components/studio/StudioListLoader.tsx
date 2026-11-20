import { connection } from "next/server";
import { StudioListPage } from "./StudioListPage";
import type { StudioKind } from "./useStudioFetch";

/** Reads DEPLOY_ENV per request (never at build time) and tells the client list whether to call the gateway. */
export async function StudioListLoader({ kind }: { kind: StudioKind }) {
  await connection();
  return <StudioListPage kind={kind} live={process.env.DEPLOY_ENV === "development"} />;
}
