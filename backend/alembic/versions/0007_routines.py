"""Routines, and workouts recorded live from one

Revision ID: 0007
Revises: 0006
Create Date: 2026-12-29
"""

from pathlib import Path

from alembic import op

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None

SQL_DIR = Path(__file__).parent / "sql"


def upgrade() -> None:
    op.execute((SQL_DIR / "0007_routines.sql").read_text())


def downgrade() -> None:
    op.execute(
        """
        DROP INDEX workouts_client_key_idx;
        ALTER TABLE workouts DROP COLUMN client_key, DROP COLUMN routine_id;
        DROP TABLE routine_sets;
        DROP TABLE routine_exercises;
        DROP TABLE routines;
        """
    )
