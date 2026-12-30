BEGIN;
ALTER TABLE team_members ADD CONSTRAINT uq_team_members_team_id UNIQUE (team_id, id);
ALTER TABLE user_roles ADD CONSTRAINT uq_user_roles_team_id UNIQUE (team_id, id);
ALTER TABLE user_roles ADD CONSTRAINT fk_user_roles_team_member FOREIGN KEY (team_id, user_id) REFERENCES team_members (team_id, user_id);
COMMIT;
