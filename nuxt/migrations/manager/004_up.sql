BEGIN;
CREATE UNIQUE INDEX uq_teams_name_ci ON teams (lower(name));
COMMIT;
