"""Alembic env.py for media-manager v0.2.

Loads SQLAlchemy metadata from app.core.database.Base which includes all v0.2 models.
"""
from logging.config import fileConfig
from pathlib import Path

from alembic import context
from sqlalchemy import engine_from_config, pool

from app.core.config import get_settings
from app.core.database import Base
# v0.2 models (ensure all model classes are imported so Base.metadata includes them)
from app.models import user, platform_account  # noqa: F401
# v0.3 models (full features)
from app.models import (  # noqa: F401
    audit_log,
    login_check_log,
    notification,
    nurture_action_set,
    nurture_schedule,
    nurture_task,
    system_config,
)

configuration = context.config
# Make script_location absolute relative to this env.py file so cwd doesn't matter.
_MIGRATIONS_DIR = Path(__file__).resolve().parent
configuration.set_main_option("script_location", str(_MIGRATIONS_DIR))
if configuration.config_file_name:
    fileConfig(configuration.config_file_name)
# Always use Settings.database_url so prod/test paths converge on the right db.
# Unit tests that want a tmp_path db should call command.upgrade(cfg, "head")
# on a cfg whose sqlalchemy.url is already set to that tmp path; we honor it.
_cfg_url = configuration.get_main_option("sqlalchemy.url")
if not _cfg_url or "app.db" in _cfg_url:  # alembic.ini default = stale relative path
    configuration.set_main_option("sqlalchemy.url", get_settings().database_url)

target_metadata = Base.metadata


def run_migrations_offline() -> None:
    context.configure(
        url=configuration.get_main_option("sqlalchemy.url"),
        target_metadata=target_metadata,
        literal_binds=True,
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    connectable = engine_from_config(
        configuration.get_section(configuration.config_ini_section),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )
    with connectable.connect() as connection:
        context.configure(connection=connection, target_metadata=target_metadata)
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()