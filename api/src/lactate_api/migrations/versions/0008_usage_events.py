"""usage statistics: page views, actions and events, daily totals, API timings, daily visitor salt

Revision ID: 0008
Revises: 0007
Create Date: 2026-12-17 18:00:00
"""
from alembic import op
import sqlalchemy as sa


revision = '0008'
down_revision = '0007'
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
        sa.Column('country', sa.String(length=2), nullable=False),
        sa.Column('city', sa.String(length=80), nullable=False),
        sa.Column('lat', sa.Float(), nullable=True),
        sa.Column('lon', sa.Float(), nullable=True),
        sa.Column('props', sa.JSON(), nullable=True),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index(op.f('ix_usage_events_at'), 'usage_events', ['at'], unique=False)
    op.create_index(op.f('ix_usage_events_user_id'), 'usage_events', ['user_id'], unique=False)
    op.create_index(op.f('ix_usage_events_visitor'), 'usage_events', ['visitor'], unique=False)
    op.create_table(
        'usage_daily',
        sa.Column('day', sa.Date(), nullable=False),
        sa.Column('kind', sa.String(length=10), nullable=False),
        sa.Column('name', sa.String(length=200), nullable=False),
        sa.Column('count', sa.Integer(), nullable=False),
        sa.Column('visitors', sa.Integer(), nullable=False),
        sa.Column('accounts', sa.Integer(), nullable=False),
        sa.PrimaryKeyConstraint('day', 'kind', 'name'),
    )
    op.create_table(
        'api_stats',
        sa.Column('day', sa.Date(), nullable=False),
        sa.Column('method', sa.String(length=10), nullable=False),
        sa.Column('route', sa.String(length=200), nullable=False),
        sa.Column('count', sa.Integer(), nullable=False),
        sa.Column('client_errors', sa.Integer(), nullable=False),
        sa.Column('server_errors', sa.Integer(), nullable=False),
        sa.Column('total_ms', sa.Float(), nullable=False),
        sa.Column('max_ms', sa.Float(), nullable=False),
        sa.Column('slow', sa.Integer(), nullable=False),
        sa.PrimaryKeyConstraint('day', 'method', 'route'),
    )
    op.create_table(
        'analytics_salts',
        sa.Column('day', sa.Date(), nullable=False),
        sa.Column('salt', sa.String(length=64), nullable=False),
        sa.PrimaryKeyConstraint('day'),
    )


def downgrade() -> None:
    op.drop_table('analytics_salts')
    op.drop_table('api_stats')
    op.drop_table('usage_daily')
    op.drop_index(op.f('ix_usage_events_visitor'), table_name='usage_events')
    op.drop_index(op.f('ix_usage_events_user_id'), table_name='usage_events')
    op.drop_index(op.f('ix_usage_events_at'), table_name='usage_events')
    op.drop_table('usage_events')
