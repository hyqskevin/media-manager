BEGIN;
ALTER TABLE roles ADD COLUMN is_system BOOLEAN NOT NULL DEFAULT FALSE;
UPDATE roles SET is_system = TRUE WHERE name IN ('admin', 'editor', 'operator', 'viewer');
CREATE UNIQUE INDEX uq_users_email_ci ON users (lower(email));
COMMIT;
