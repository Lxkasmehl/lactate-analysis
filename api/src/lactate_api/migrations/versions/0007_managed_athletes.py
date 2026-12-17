"""athlete profiles kept by a coach (no account of their own)

Revision ID: 0007
Revises: 0006
Create Date: 2026-12-17 15:00:00
"""
from alembic import op
import sqlalchemy as sa


revision = '0007'
down_revision = '0006'
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table('users', schema=None) as batch_op:
        batch_op.add_column(sa.Column('managed_by_id', sa.String(length=36), nullable=True))
        batch_op.create_index(batch_op.f('ix_users_managed_by_id'), ['managed_by_id'], unique=False)
        batch_op.create_foreign_key('fk_users_managed_by_id_users', 'users', ['managed_by_id'], ['id'], ondelete='CASCADE')


def downgrade() -> None:
    with op.batch_alter_table('users', schema=None) as batch_op:
        batch_op.drop_constraint('fk_users_managed_by_id_users', type_='foreignkey')
        batch_op.drop_index(batch_op.f('ix_users_managed_by_id'))
        batch_op.drop_column('managed_by_id')
