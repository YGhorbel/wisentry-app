import "server-only";
import { headers } from "next/headers";

/**
 * The incoming request as a `Request`, for `resolveSession` in pages and Server Actions (A2). Only the headers matter: the session cookie,
 * and for a Server Action (POST) the Origin, which `requestSession` checks against our own site. The URL is never read.
 */
export async function pageRequest(method: "GET" | "POST" = "GET"): Promise<Request> {
  return new Request("http://dashboard.invalid/dashboard", { method, headers: new Headers(await headers()) });
}
