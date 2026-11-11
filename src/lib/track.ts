export type TrackEvent =
  | "hero_cta_clicked"
  | "startup_input_submitted"
  | "manual_description_selected"
  | "sample_report_opened"
  | "report_preview_completed"
  | "signup_started"
  | "waitlist_opened"
  | "waitlist_submitted"
  | "onboarding_started"
  | "url_submitted"
  | "brief_confirmed"
  | "continue_clicked"
  | "first_report_started";

/** Funnel-event hook. Intentionally a no-op until analytics is chosen; sends nothing anywhere. */
export function track(event: TrackEvent): void {
  void event;
}
