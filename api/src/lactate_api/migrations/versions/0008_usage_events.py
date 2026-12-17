"""usage statistics: page views and actions, daily visitor salt

Revision ID: 0008
Revises: 0006
Create Date: 2026-12-17 18:00:00
"""
from alembic import op
import sqlalchemy as sa


revision = '0008'
down_revision = '0006'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'usage_events',
        sa.Column('id', sa.Integer(), autoincrement=True, nullable=False),
        sa.Column('at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('kind', sa.String(length=10), nullable=False),
        sa.Column('name', sa.String(length=200), nullable=False),
        sa.Column('user_id', sa.String(length=36), nullable=True),
        sa.Column('visitor', sa.String(length=16), nullable=False),
        sa.Column('scope', sa.String(length=10), nullable=False),
        sa.Column('referrer', sa.String(length=200), nullable=False),
        sa.Column('device', sa.String(length=10), nullable=False),
        sa.Column('browser', sa.String(length=20), nullable=False),
        sa.Column('os', sa.String(length=20), nullable=False),
        sa.Column('lang', sa.String(length=10), nullable=False),
        sa.Column('tz', sa.String(length=50), nullable=False),
        sa.Column('props', sa.JSON(), nullable=True),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index(op.f('ix_usage_events_at'), 'usage_events', ['at'], unique=False)
    op.create_index(op.f('ix_usage_events_user_id'), 'usage_events', ['user_id'], unique=False)
    op.create_index(op.f('ix_usage_events_visitor'), 'usage_events', ['visitor'], unique=False)
    op.create_table(
        'analytics_salts',
        sa.Column('day', sa.Date(), nullable=False),
        sa.Column('salt', sa.String(length=64), nullable=False),
        sa.PrimaryKeyConstraint('day'),
    )


def downgrade() -> None:
    op.drop_table('analytics_salts')
    op.drop_index(op.f('ix_usage_events_visitor'), table_name='usage_events')
    op.drop_index(op.f('ix_usage_events_user_id'), table_name='usage_events')
    op.drop_index(op.f('ix_usage_events_at'), table_name='usage_events')
    op.drop_table('usage_events')
