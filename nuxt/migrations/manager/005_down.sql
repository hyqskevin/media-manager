BEGIN;
ALTER TABLE user_roles DROP CONSTRAINT fk_user_roles_team_member;
ALTER TABLE user_roles DROP CONSTRAINT uq_user_roles_team_id;
ALTER TABLE team_members DROP CONSTRAINT uq_team_members_team_id;
COMMIT;
