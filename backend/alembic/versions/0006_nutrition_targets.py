"""Daily nutrition targets, and which meal a food belonged to

Revision ID: 0006
Revises: 0005
Create Date: 2026-12-29
"""

from pathlib import Path

from alembic import op

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None

SQL_DIR = Path(__file__).parent / "sql"


def upgrade() -> None:
    op.execute((SQL_DIR / "0006_nutrition_targets.sql").read_text())


def downgrade() -> None:
    op.execute(
        """
        DROP INDEX food_items_custom_name_idx;
        ALTER TABLE nutrition_entries DROP COLUMN meal;
        ALTER TABLE users
            DROP COLUMN target_calories,
            DROP COLUMN target_protein_g,
            DROP COLUMN target_carbs_g,
            DROP COLUMN target_fat_g;
        """
    )
