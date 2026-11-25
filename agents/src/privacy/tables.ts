/**
 * Every `app` table that carries a project_id, children first: a delete walks this list top to bottom, so a row is never removed while another row
 * still points at it. A test reads the migrations and fails when a table with a project_id is missing here, or listed after a table it points at,
 * so a new migration cannot silently escape data deletion.
 */
export const PROJECT_TABLES = [
  "claim_evidence", "report_feedback", "report_sections", "reports",
  "insights", "insight_themes", "insight_runs", "market_events", "page_watches", "monitor_alerts", "monitor_runs", "theme_observations", "monitor_theme_members", "monitor_themes",
  "vis_mentions", "vis_daily", "vis_answers", "vis_runs", "vis_prompts", "vis_entities", "vis_settings", "project_leases",
  "listener_signals", "listener_posts", "listener_jobs", "listener_runs", "classifier_cache",
  "claims", "evidence", "ledger_sources",
  "first_runs", "briefs", "onboardings", "inbox_items",
  "crawl_ai_access", "crawl_issues", "crawl_pages", "crawl_runs",
  "bing_links", "bing_sitemaps", "bing_rows", "bing_pulls",
  "gsc_prompt_matches", "gsc_inspections", "gsc_sitemaps", "gsc_rows", "gsc_pulls",
  "ai_referral_pulls", "ai_referral_daily", "ai_crawler_daily",
  "run_steps", "runs",
  "spend_events", "spend_holds", "project_limits",
  "project_class_events", "digest_prefs",
  "capability_misses",
] as const;
/** Large vector columns left out of an export. */
export const EXPORT_SKIP_COLUMNS = ["embedding", "embedding_768", "centroid", "centroid_768"] as const;
