"""Assisted lifts: store the machine's help apart from the weight lifted

Revision ID: 0005
Revises: 0004
Create Date: 2026-12-28
"""

from pathlib import Path

from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None

SQL_DIR = Path(__file__).parent / "sql"


def upgrade() -> None:
    op.execute((SQL_DIR / "0005_assisted_lifts.sql").read_text())


def downgrade() -> None:
    """Put the help back in weight_kg, where 0004 kept it.

    The view has to be dropped and rebuilt: CREATE OR REPLACE can add a
    column to a view but never remove one.
    """
    op.execute(
        """
        DROP VIEW v_set_details;

        ALTER TABLE sets DROP CONSTRAINT sets_assisted_has_no_load;
        UPDATE sets SET weight_kg = assistance_kg WHERE assistance_kg > 0;
        ALTER TABLE sets DROP COLUMN assistance_kg;

        ALTER TABLE exercise_links DROP COLUMN external_type;

        CREATE VIEW v_set_details AS
        SELECT s.id AS set_id, w.user_id, w.id AS workout_id, w.performed_on,
               we.id AS workout_exercise_id, we.order_index, we.superset_group,
               e.id AS exercise_id, e.name AS exercise_name, e.category,
               s.set_number, s.weight_kg, s.reps, s.rpe, s.is_warmup, s.volume_kg
        FROM sets s
        JOIN workout_exercises we ON we.id = s.workout_exercise_id
        JOIN workouts          w  ON w.id  = we.workout_id
        JOIN exercises         e  ON e.id  = we.exercise_id;
        """
    )
