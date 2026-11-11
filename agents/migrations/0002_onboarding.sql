-- Brick 3: one row per onboarding. Counters and flags only; never message text, emails or Brief values.
CREATE TABLE IF NOT EXISTS app.onboardings (
  project_id          text PRIMARY KEY,
  thread_id           text        NOT NULL,
  rev                 integer     NOT NULL DEFAULT 0,
  status              text        NOT NULL DEFAULT 'active' CHECK (status IN ('active','finalized')),
  turns               integer     NOT NULL DEFAULT 0 CHECK (turns >= 0),
  input_tokens        integer     NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens       integer     NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  state               jsonb       NOT NULL DEFAULT '{}'::jsonb,
  final_brief_version integer,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
