-- H11 (ADR #158 D5 step 1): the decision log is a view over rows that already exist, so it adds no table, no index and no writer.
-- It unions decided inbox items (status not open), report feedback and Brief versions, and holds ids, enums and times only:
-- never inbox detail or resume, Brief content, or decided_by. A view stores no rows, so data deletion goes through its base tables
-- (all three are in agents/src/privacy/tables.ts). The D5 step 2 table waits for its first consumer, whose row adds it. Idempotent.
CREATE OR REPLACE VIEW app.decision_log AS
  SELECT project_id, 'inbox'::text AS source, id AS source_id, decided_at AS at,
         gate, status, NULL::text AS report_id, NULL::text AS section_id, NULL::text AS value, NULL::text AS reason,
         NULL::integer AS version, NULL::text AS created_by
  FROM app.inbox_items WHERE status <> 'open' AND decided_at IS NOT NULL
  UNION ALL
  SELECT project_id, 'report_feedback'::text, id::text, created_at,
         NULL::text, NULL::text, report_id, section_id, value, reason,
         NULL::integer, NULL::text
  FROM app.report_feedback
  UNION ALL
  SELECT project_id, 'brief'::text, id::text, created_at,
         NULL::text, NULL::text, NULL::text, NULL::text, NULL::text, NULL::text,
         version, created_by
  FROM app.briefs;
