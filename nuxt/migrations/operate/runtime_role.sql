-- Run with psql -v db_name=... -v app_role=... in the target database.
-- Configure a password out of band; do not use this role for migrations.
CREATE ROLE :"app_role" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT PASSWORD NULL;
REVOKE ALL ON DATABASE :"db_name" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db_name" TO :"app_role";
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO :"app_role";
GRANT SELECT, INSERT, UPDATE, DELETE ON platforms, media_accounts, workflow_tasks, publish_tasks, materials, content_schedule, collections, collection_items, workflow_rules, workflow_rule_logs, account_daily_stats, article_metrics, event_outbox TO :"app_role";
