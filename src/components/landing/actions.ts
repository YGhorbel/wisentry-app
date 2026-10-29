import { track } from "@/lib/track";

/** Scroll to the sources heading and move focus there. */
export function openSampleReport(): void {
  track("sample_report_opened");
  const h = document.getElementById("sources-title");
  if (!h) return;
  h.scrollIntoView?.({ block: "start" });
  h.focus({ preventScroll: true });
}
