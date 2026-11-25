-- Q3b (#265, arch F2): a capability_request's detail is closed, as in zod (CapabilityDetail, src/inbox/schema.ts): exactly five keys,
-- each an id or an enum, so a bucket key can never carry idea text. Other gates are unchanged. The lists are guarded by a drift test
-- (tests/capability-topic-enum.test.ts). Added NOT VALID, then validated, so old rows are checked once; VALIDATE fails if an old row
-- holds a free topic slug. A JSON null would make a comparison NULL and pass a CHECK, so the key test strips nulls first. Idempotent; applied by `npm run db:migrate` (scripts/migrate.ts), never drizzle-kit.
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
