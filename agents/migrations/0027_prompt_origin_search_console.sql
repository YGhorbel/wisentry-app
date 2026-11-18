-- A13: prompts found from Search Console queries get their own origin, next to brief, user and suggested.
-- Widens the allowed origins of app.vis_prompts by one value (entities keep their own list). Idempotent; applied by `npm run db:migrate`.
ALTER TABLE app.vis_prompts DROP CONSTRAINT IF EXISTS vis_prompts_source_check;
ALTER TABLE app.vis_prompts ADD CONSTRAINT vis_prompts_source_check CHECK (source IN ('brief','user','suggested','search_console'));
