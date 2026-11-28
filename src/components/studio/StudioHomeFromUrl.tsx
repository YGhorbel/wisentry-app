"use client";

import { useSearchParams } from "next/navigation";
import { cleanPrefill } from "@/lib/studio/prefill";
import { questionForIntent } from "@/lib/studio/sample";
import { StudioHome } from "./StudioHome";

/**
 * Studio home with the composer prefilled. A known `?intent=<id>` (a group's lead intent) prefills that group's own question;
 * otherwise `?q=` is used. Never sends it.
 */
export function StudioHomeFromUrl() {
  const params = useSearchParams();
  const q = questionForIntent(params.get("intent")) || cleanPrefill(params.get("q"));
  return <StudioHome key={q} initialValue={q} />;
}
