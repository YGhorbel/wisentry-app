-- Brick 8 review fix: deleting a project's data must not lower the month's overall spend. The spend record is not deleted: the project id is replaced by an
-- "erased:" hash inside the delete transaction (which sets app.erase_project), and every other update stays refused.
CREATE OR REPLACE FUNCTION app.spend_events_append_only() RETURNS trigger AS $$
BEGIN
  IF current_setting('app.erase_project', true) = 'on'
     AND NEW.project_id LIKE 'erased:%' AND NEW.run_id = 'erased'
     AND NEW.usd = OLD.usd AND NEW.at = OLD.at AND NEW.kind = OLD.kind AND NEW.input_tokens = OLD.input_tokens AND NEW.output_tokens = OLD.output_tokens THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'spend_events is append-only';
END $$ LANGUAGE plpgsql;
