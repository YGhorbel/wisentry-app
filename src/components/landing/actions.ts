import { track } from "@/lib/track";

/** Scroll to the sample report heading and move focus there. */
export function openSampleReport(): void {
  track("sample_report_opened");
  const h = document.getElementById("report-title");
  if (!h) return;
  h.scrollIntoView?.({ block: "start" });
  h.focus({ preventScroll: true });
}
