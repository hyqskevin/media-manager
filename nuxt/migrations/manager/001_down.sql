BEGIN;
DROP TABLE audit_logs, user_roles, roles, team_members, teams, users;
DROP FUNCTION set_updated_at();
COMMIT;
