-- Run as an administrator in the target manager database with psql variables
-- db_name and app_role. Set a login password separately via a secrets manager.
CREATE ROLE :"app_role" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT PASSWORD NULL;
REVOKE ALL ON DATABASE :"db_name" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db_name" TO :"app_role";
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO :"app_role";
GRANT SELECT, INSERT, UPDATE ON users TO :"app_role";
GRANT SELECT, INSERT, UPDATE, DELETE ON teams, team_members, roles, user_roles TO :"app_role";
GRANT SELECT, INSERT ON audit_logs TO :"app_role";
GRANT SELECT, INSERT, UPDATE, DELETE ON refresh_sessions TO :"app_role";
