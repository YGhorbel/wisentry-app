/**
 * Data contract of the monitor (step J), for the founder's alert and theme views. Types only: no component is built here.
 * Read through `GET /api/monitor/themes` and `GET /api/monitor/alerts[?status=routed|counted|suppressed&limit=]`. Numbers and ids only,
 * except a theme's short label (a name made from public posts). Alerts that need a decision also appear in the inbox as `gate: "alert"`.
 */
export type AlertRule = "theme_recurring" | "theme_growing" | "visibility_drop" | "competitor_entered" | "competitor_event";
export type AlertStatus = "routed" | "counted" | "suppressed";
export type ThemeFlag = "small_sample" | "concentrated";

export type MonitorAlert = {
  id: string;
  rule: AlertRule;
  subjectKind: "theme" | "entity" | "event";
  /** A theme id (`mth_…`), a tracked entity id (`ent_…`) or an event id. */
  subjectId: string;
  day: string;
  before: Record<string, number | string | boolean | null>;
  after: Record<string, number | string | boolean | null>;
  /** Evidence ids of this project that show why (read them with the report's evidence explorer). Empty for a visibility alert. */
  evidenceIds: string[];
  /** `routed`: in the inbox. `counted`: shown as a count only. `suppressed`: repeated inside the cooldown (`reason: "cooldown"`). */
  status: AlertStatus;
  /** A reason id, for example `cooldown` or `alert_cap`. */
  reason?: string;
  createdAt: string;
};
export type MonitorAlertList = { alerts: MonitorAlert[] };

export type ThemeTrend = {
  id: string;
  label?: string;
  size: number;
  firstDay: string;
  lastDay: string;
  recurring: boolean;
  growing: boolean;
  flags: ThemeFlag[];
  numbers: { items14: number; days: number; sources: number; topShare: number; items7: number; prev7: number };
  /** Items and independent sources per day over the last 28 days; days with no items are absent. */
  series: Array<{ day: string; items: number; sources: number }>;
};
export type MonitorThemeList = { today: string; themes: ThemeTrend[] };

/** Plain wording for each rule, so the page does not invent any. Numbers are filled in from `before` and `after`. */
export const ALERT_RULE_LABEL: Record<AlertRule, string> = {
  theme_recurring: "A topic keeps coming back",
  theme_growing: "A topic is growing",
  visibility_drop: "AI answers mention you less",
  competitor_entered: "A competitor now shows up in AI answers",
  competitor_event: "News about a competitor",
};
