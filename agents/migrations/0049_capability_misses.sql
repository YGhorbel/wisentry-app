-- Founder chat step 3 (docs/superpowers/plans/2026-11-24-founder-chat.md, plan #268): the capability-miss counter. One row per project, UTC day,
-- widget group, closest widget id and reason, with a count. Idempotent; applied by `npm run db:migrate` (scripts/migrate.ts), never drizzle-kit.
-- Ids, enums, a day and a count only (founder answer Q3): no ask text, no hash of it, no user id. Rows older than 90 days are swept daily.
-- `widget_group` because `group` is a reserved word; `closest_widget_id` is 'none' when nothing is close. `router_none` is for step 6.
CREATE TABLE IF NOT EXISTS app.capability_misses (
  project_id         text    NOT NULL CHECK (length(project_id) BETWEEN 1 AND 200),
  day                date    NOT NULL,
  widget_group       text    NOT NULL CHECK (widget_group IN ('showing-up','ai-answers','cited','engines','google','changed','customers','none')),
  closest_widget_id  text    NOT NULL CHECK (closest_widget_id ~ '^[a-z0-9-]{1,40}$'),
  reason             text    NOT NULL CHECK (reason IN ('no_match','not_showable','not_in_class','router_none')),
  n                  integer NOT NULL DEFAULT 1 CHECK (n > 0),
  PRIMARY KEY (project_id, day, widget_group, closest_widget_id, reason)
);
CREATE INDEX IF NOT EXISTS capability_misses_day_idx ON app.capability_misses (day);
