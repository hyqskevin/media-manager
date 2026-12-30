BEGIN;
DROP INDEX uq_users_email_ci;
ALTER TABLE roles DROP COLUMN is_system;
COMMIT;
