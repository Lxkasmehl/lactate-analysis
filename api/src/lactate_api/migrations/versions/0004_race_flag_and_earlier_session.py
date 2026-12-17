"""race flag and earlier hard session instead of workout types

Revision ID: 0004
Revises: 0003
Create Date: 2026-12-17 12:30:00
"""
from alembic import op
import sqlalchemy as sa


revision = '0004'
down_revision = '0003'
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table('training_sessions', schema=None) as batch_op:
        batch_op.add_column(sa.Column('is_race', sa.Boolean(), server_default=sa.false(), nullable=False))
        batch_op.add_column(sa.Column('earlier_hard_session', sa.Boolean(), nullable=True))
    # The old type "Race" becomes the flag; other types stay as they were (labels of older sessions).
    op.execute("UPDATE training_sessions SET is_race = true WHERE workout_type = 'Race'")


def downgrade() -> None:
    with op.batch_alter_table('training_sessions', schema=None) as batch_op:
        batch_op.drop_column('earlier_hard_session')
        batch_op.drop_column('is_race')
