-- Run as the dedicated operate database owner, never as Manager's role.
BEGIN;
CREATE TABLE IF NOT EXISTS operate_account_groups (
  id uuid PRIMARY KEY, team_id uuid NOT NULL, name text NOT NULL,
  UNIQUE (team_id, name)
);
CREATE TABLE IF NOT EXISTS operate_accounts (
  id uuid PRIMARY KEY, team_id uuid NOT NULL, group_id uuid REFERENCES operate_account_groups(id),
  platform text NOT NULL, account_name text NOT NULL,
  status text NOT NULL DEFAULT 'relogin_required', token_hash text NOT NULL UNIQUE,
  last_auth_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS operate_workflow_tasks (
  id uuid PRIMARY KEY, team_id uuid NOT NULL, title text NOT NULL,
  draft_id uuid, poster_id uuid, scheduled_at timestamptz, assignee_id uuid,
  stage text NOT NULL DEFAULT 'todo' CHECK (stage IN ('todo','in_progress','review','ready_to_publish','done')),
  review_version text, review_snapshot jsonb, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS operate_publish_tasks (
  id uuid PRIMARY KEY, team_id uuid NOT NULL, workflow_task_id uuid NOT NULL REFERENCES operate_workflow_tasks(id),
  review_version text NOT NULL, media_account_id uuid NOT NULL REFERENCES operate_accounts(id), platform text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending','publishing','success','failed','unknown','cancelled')),
  platform_post_id text, platform_post_url text, error_message text, published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workflow_task_id, review_version, media_account_id)
);
CREATE TABLE IF NOT EXISTS operate_pending_confirmations (
  id uuid PRIMARY KEY, team_id uuid NOT NULL, workflow_task_id uuid NOT NULL REFERENCES operate_workflow_tasks(id),
  draft_id uuid NOT NULL, publish_task_ids uuid[] NOT NULL, published_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','confirmed','unlocked')),
  last_error text, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workflow_task_id, publish_task_ids)
);
COMMIT;
