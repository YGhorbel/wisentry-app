"use client";

import { useSearchParams } from "next/navigation";
import { cleanPrefill } from "@/lib/studio/prefill";
import { StudioHome } from "./StudioHome";

/** Studio home with the composer prefilled from `?q=`. Never sends it. */
export function StudioHomeFromUrl() {
  const q = cleanPrefill(useSearchParams().get("q"));
  return <StudioHome key={q} initialValue={q} />;
}
