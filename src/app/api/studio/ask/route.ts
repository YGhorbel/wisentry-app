import { connection } from "next/server";
import { sourceFor } from "@/server/dashboard/source";
import { handleAsk } from "@/server/studio/ask";

/** The v0 ask route (H28). A static segment, so it wins over the `[[...path]]` Studio gateway beside it. POST only. */
export async function POST(request: Request) {
  await connection(); // per-request: never prerendered at build time, never cached
  return handleAsk(request, { env: process.env, sourceFor });
}
