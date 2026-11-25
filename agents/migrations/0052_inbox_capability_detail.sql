-- Q3b (#265, arch F2): a capability_request's detail is closed, as in zod (CapabilityDetail, src/inbox/schema.ts): exactly five keys,
-- each an id or an enum, so a bucket key can never carry idea text. Other gates are unchanged. The lists are guarded by a drift test
-- (tests/capability-topic-enum.test.ts). Added NOT VALID, then validated, so old rows are checked once. A JSON null would make a
-- comparison NULL and pass a CHECK, so the key test strips nulls first. Idempotent; applied by `npm run db:migrate` (scripts/migrate.ts), never drizzle-kit.
-- Under 0051 a topic was a free slug (the old stand-in regex), so before the CHECK an old row's topic outside the enum becomes 'other'
-- and any key beyond the five is dropped. The other four were closed in zod already; a row missing one still fails VALIDATE (no value
-- is invented). Ids, status and outcome are kept (tests/inbox-capability-detail-pg.test.ts).
UPDATE app.inbox_items SET detail = jsonb_strip_nulls(jsonb_build_object(
    'topic_id', CASE WHEN detail->>'topic_id' = ANY (ARRAY['demand','objection','segment','competitor','fact','why','revenue','traffic','other']) THEN detail->>'topic_id' ELSE 'other' END,
    'gap_type', detail->'gap_type', 'widget_group', detail->'widget_group', 'closest_widget_id', detail->'closest_widget_id', 'reason', detail->'reason'))
  WHERE gate = 'capability_request';
ALTER TABLE app.inbox_items DROP CONSTRAINT IF EXISTS inbox_items_capability_detail_check;
ALTER TABLE app.inbox_items ADD CONSTRAINT inbox_items_capability_detail_check
  CHECK (gate <> 'capability_request' OR (
    detail->>'topic_id' IN ('demand','objection','segment','competitor','fact','why','revenue','traffic','other')
    AND detail->>'gap_type' = 'not_known_yet'
    AND detail->>'widget_group' IN ('showing-up','ai-answers','cited','engines','google','changed','customers','none')
    AND detail->>'closest_widget_id' ~ '^[a-z0-9-]{1,40}$'
    AND detail->>'reason' IN ('no_match','not_showable','not_in_class','router_none')
    AND jsonb_strip_nulls(detail) ?& ARRAY['topic_id','gap_type','widget_group','closest_widget_id','reason']
    AND detail - ARRAY['topic_id','gap_type','widget_group','closest_widget_id','reason'] = '{}'::jsonb
  )) NOT VALID;
ALTER TABLE app.inbox_items VALIDATE CONSTRAINT inbox_items_capability_detail_check;
