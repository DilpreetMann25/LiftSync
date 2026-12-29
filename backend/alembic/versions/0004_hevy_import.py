"""Hevy import: provenance, sync runs, exercise links, encrypted keys

Revision ID: 0004
Revises: 0003
Create Date: 2026-10-09
"""

from pathlib import Path

from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None

SQL_DIR = Path(__file__).parent / "sql"


def upgrade() -> None:
    op.execute((SQL_DIR / "0004_hevy_import.sql").read_text())


def downgrade() -> None:
    """Reverse in dependency order.

    Downgrading deletes every imported workout first: their rows would
    otherwise violate nothing, but they'd lose the only record of where
    they came from, and a later re-upgrade would import them twice.
    """
    op.execute(
        """
        ALTER TABLE nutrition_entries
            DROP CONSTRAINT nutrition_entries_food_item_id_fkey,
            ADD CONSTRAINT nutrition_entries_food_item_id_fkey
                FOREIGN KEY (food_item_id) REFERENCES food_items(id) ON DELETE RESTRICT;

        ALTER TABLE workout_exercises
            DROP CONSTRAINT workout_exercises_exercise_id_fkey,
            ADD CONSTRAINT workout_exercises_exercise_id_fkey
                FOREIGN KEY (exercise_id) REFERENCES exercises(id) ON DELETE RESTRICT;

        DROP TABLE IF EXISTS user_integrations;
        DROP TABLE IF EXISTS exercise_links;

        DELETE FROM workouts WHERE source <> 'manual';
        DROP INDEX IF EXISTS workouts_external_idx;
        ALTER TABLE workouts
            DROP CONSTRAINT IF EXISTS workouts_external_consistency,
            DROP COLUMN IF EXISTS import_run_id,
            DROP COLUMN IF EXISTS external_updated_at,
            DROP COLUMN IF EXISTS external_id,
            DROP COLUMN IF EXISTS source,
            DROP COLUMN IF EXISTS title;

        DROP TABLE IF EXISTS import_runs;
        ALTER TABLE users DROP COLUMN IF EXISTS timezone;
        """
    )
