"""training phases (breaks, easy running only) and training days from the watch

Revision ID: 0006
Revises: 0005
Create Date: 2026-12-17 13:30:00
"""
from alembic import op
import sqlalchemy as sa


revision = '0006'
down_revision = '0005'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table('training_phases',
    sa.Column('id', sa.String(length=36), nullable=False),
    sa.Column('athlete_id', sa.String(length=36), nullable=False),
    sa.Column('kind', sa.String(length=20), nullable=False),
    sa.Column('start_date', sa.Date(), nullable=False),
    sa.Column('end_date', sa.Date(), nullable=True),
    sa.Column('note', sa.String(length=300), nullable=False),
    sa.Column('source', sa.String(length=20), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('(CURRENT_TIMESTAMP)'), nullable=False),
    sa.ForeignKeyConstraint(['athlete_id'], ['users.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id')
    )
    with op.batch_alter_table('training_phases', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_training_phases_athlete_id'), ['athlete_id'], unique=False)
    op.create_table('training_days',
    sa.Column('id', sa.Integer(), autoincrement=True, nullable=False),
    sa.Column('athlete_id', sa.String(length=36), nullable=False),
    sa.Column('date', sa.Date(), nullable=False),
    sa.Column('run_km', sa.Float(), nullable=False),
    sa.Column('run_min', sa.Float(), nullable=False),
    sa.Column('runs', sa.Integer(), nullable=False),
    sa.Column('easy_m', sa.Float(), nullable=False),
    sa.Column('easy_beats', sa.Float(), nullable=False),
    sa.Column('workouts', sa.Integer(), server_default='0', nullable=False),
    sa.Column('rated', sa.Integer(), server_default='0', nullable=False),
    sa.ForeignKeyConstraint(['athlete_id'], ['users.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('athlete_id', 'date')
    )
    with op.batch_alter_table('training_days', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_training_days_athlete_id'), ['athlete_id'], unique=False)


def downgrade() -> None:
    op.drop_table('training_days')
    op.drop_table('training_phases')
