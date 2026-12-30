"""v0.7 account management redesign

Drops daily_quota_seconds + target_board_name from platform_accounts.
(v0.7 用户决策：账号不持有"每日时长秒数"和"指定收藏夹"字段)

Revision ID: 0028
Revises: 0027
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0028"
down_revision = "0027"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # 删除 v0.2/v0.6 字段
    with op.batch_alter_table("platform_accounts") as batch_op:
        batch_op.drop_column("daily_quota_seconds")
        batch_op.drop_column("target_board_name")


def downgrade() -> None:
    # 回滚：恢复字段
    with op.batch_alter_table("platform_accounts") as batch_op:
        batch_op.add_column(
            sa.Column(
                "daily_quota_seconds",
                sa.Integer(),
                nullable=False,
                server_default=sa.text("14400"),
            )
        )
        batch_op.add_column(
            sa.Column(
                "target_board_name",
                sa.String(length=64),
                nullable=True,
            )
        )