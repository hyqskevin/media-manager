BEGIN;
DROP TABLE article_metrics, account_daily_stats, workflow_rule_logs, workflow_rules, collection_items, collections, content_schedule, materials, publish_tasks, workflow_tasks, media_accounts, platforms;
DROP FUNCTION set_updated_at();
COMMIT;
