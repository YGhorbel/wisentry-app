import { connection } from "next/server";
import { claimsLive } from "./ClaimsLoader";
import { GapsPage } from "./GapsPage";

/** Reads the env per request (never at build time) and tells the client page whether to call the gateway. Same rule as AI claims. */
export async function GapsPageLoader() {
  await connection();
  return <GapsPage live={claimsLive(process.env)} />;
}
