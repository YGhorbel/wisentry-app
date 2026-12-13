import { NextResponse, type NextRequest } from "next/server";
import { pageGate } from "@/server/auth/page-gate";

/** Sign-in redirects for the founder pages (D3). The logic and its tests live in `src/server/auth/page-gate.ts`. */
export async function proxy(request: NextRequest) {
  return (await pageGate(request, process.env)) ?? NextResponse.next();
}

export const config = { matcher: ["/studio", "/studio/:path*", "/onboarding", "/dashboard", "/dashboard/:path*", "/signin", "/signin/:path*"] };
