import { connection } from "next/server";
import { authMode } from "@/server/auth/mode";
import { StudioListPage } from "./StudioListPage";
import type { StudioKind } from "./useStudioFetch";

/** Reads the auth mode per request (never at build time) and tells the client list whether to call the gateway: live once a sign-in or the dev session guards it. */
export async function StudioListLoader({ kind }: { kind: StudioKind }) {
  await connection();
  return <StudioListPage kind={kind} live={authMode(process.env) !== "none"} />;
}
