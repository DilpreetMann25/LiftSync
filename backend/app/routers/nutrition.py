"""Food and bodyweight logging — the two daily numbers beside training.

ONE SOURCE OF TRUTH FOR A DAY'S TOTALS
--------------------------------------
nutrition_logs holds a day's totals; nutrition_entries holds the foods
behind them. That is the same fact stored twice, which is how two numbers
on one screen end up disagreeing.

The totals stay because every analytics query and the AI coach read them,
and summing entries on each read would be slow. So there is one rule that
keeps them honest: nothing in this file ever ADDS to a total. After any
change, _recalculate() rebuilds it from the entries, inside the same
transaction. It cannot drift, because it is never adjusted -- only
replaced.
"""

from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import text
from sqlalchemy.engine import Connection
from sqlalchemy.exc import IntegrityError

from app.db import get_connection
from app.dependencies import get_current_user
from app.schemas import (
    BodyweightIn,
    BodyweightOut,
    FoodIn,
    FoodOut,
    NutritionDay,
    NutritionEntryIn,
    NutritionTargets,
)

router = APIRouter(prefix="/api/v1", tags=["nutrition"])


# ---------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------
def _recalculate(conn: Connection, log_id: int) -> None:
    """Rebuild one day's totals from its foods.

    A day with no foods left is deleted rather than set to zero. Zero
    calories is a claim ("I ate nothing"); no row means "not logged".
    The 28-day averages would treat those very differently.
    """
    conn.execute(
        text(
            """
            UPDATE nutrition_logs nl
            SET calories  = t.calories,
                protein_g = t.protein_g,
                carbs_g   = t.carbs_g,
                fat_g     = t.fat_g
            FROM (
                SELECT ROUND(SUM(ne.quantity_g * f.calories_per_100g / 100))    AS calories,
                       ROUND(SUM(ne.quantity_g * f.protein_per_100g  / 100), 2) AS protein_g,
                       ROUND(SUM(ne.quantity_g * f.carbs_per_100g    / 100), 2) AS carbs_g,
                       ROUND(SUM(ne.quantity_g * f.fat_per_100g      / 100), 2) AS fat_g
                FROM nutrition_entries ne
                JOIN food_items f ON f.id = ne.food_item_id
                WHERE ne.nutrition_log_id = :log_id
            ) t
            WHERE nl.id = :log_id;
            """
        ),
        {"log_id": log_id},
    )
    conn.execute(
        text(
            """
            DELETE FROM nutrition_logs
            WHERE id = :log_id
              AND NOT EXISTS (
                  SELECT 1 FROM nutrition_entries WHERE nutrition_log_id = :log_id
              );
            """
        ),
        {"log_id": log_id},
    )


def _load_targets(conn: Connection, user_id: int) -> dict:
    return dict(
        conn.execute(
            text(
                """
                SELECT target_calories  AS calories,
                       target_protein_g AS protein_g,
                       target_carbs_g   AS carbs_g,
                       target_fat_g     AS fat_g
                FROM users WHERE id = :user_id;
                """
            ),
            {"user_id": user_id},
        ).mappings().one()
    )


def _load_day(conn: Connection, user_id: int, day: date) -> dict:
    """One day: totals, targets, and every food in it."""
    log = conn.execute(
        text(
            """
            SELECT id, calories, protein_g, carbs_g, fat_g
            FROM nutrition_logs
            WHERE user_id = :user_id AND logged_on = :day;
            """
        ),
        {"user_id": user_id, "day": day},
    ).mappings().first()

    entries = []
    if log is not None:
        entries = conn.execute(
            text(
                """
                SELECT ne.id, ne.meal, f.name AS food_name, ne.quantity_g,
                       ROUND(ne.quantity_g * f.calories_per_100g / 100)    AS calories,
                       ROUND(ne.quantity_g * f.protein_per_100g  / 100, 1) AS protein_g
                FROM nutrition_entries ne
                JOIN food_items f ON f.id = ne.food_item_id
                WHERE ne.nutrition_log_id = :log_id
                ORDER BY ne.id;
                """
            ),
            {"log_id": log["id"]},
        ).mappings().all()

    # So an empty day can point at the last one that was not.
    last_logged_on = conn.execute(
        text(
            """
            SELECT MAX(logged_on) FROM nutrition_logs
            WHERE user_id = :user_id AND logged_on < :day;
            """
        ),
        {"user_id": user_id, "day": day},
    ).scalar()

    return {
        "date": day,
        "calories": log["calories"] if log else None,
        "protein_g": log["protein_g"] if log else None,
        "carbs_g": log["carbs_g"] if log else None,
        "fat_g": log["fat_g"] if log else None,
        "targets": _load_targets(conn, user_id),
        "entries": [dict(row) for row in entries],
        "last_logged_on": last_logged_on,
    }


# ---------------------------------------------------------------
# Foods
# ---------------------------------------------------------------
FOOD_COLUMNS = """
    id, name, calories_per_100g, protein_per_100g, carbs_per_100g, fat_per_100g,
    created_by_user_id IS NOT NULL AS is_custom
"""


@router.get("/foods", response_model=list[FoodOut])
def list_foods(
    conn: Connection = Depends(get_connection),
    current_user: dict = Depends(get_current_user),
) -> list[dict]:
    """The shared food list plus the ones you added."""
    rows = conn.execute(
        text(
            f"""
            SELECT {FOOD_COLUMNS} FROM food_items
            WHERE created_by_user_id IS NULL OR created_by_user_id = :user_id
            ORDER BY name;
            """
        ),
        {"user_id": current_user["id"]},
    ).mappings().all()
    return [dict(row) for row in rows]


@router.post("/foods", response_model=FoodOut, status_code=status.HTTP_201_CREATED)
def create_food(
    payload: FoodIn,
    conn: Connection = Depends(get_connection),
    current_user: dict = Depends(get_current_user),
) -> dict:
    """Add a food only you can see.

    The database decides whether the name is taken. Checking first and
    inserting second leaves a gap where a double click gets both rows in;
    a unique index has no gap.
    """
    try:
        row = conn.execute(
            text(
                f"""
                INSERT INTO food_items
                    (name, calories_per_100g, protein_per_100g,
                     carbs_per_100g, fat_per_100g, created_by_user_id)
                VALUES (:name, :calories_per_100g, :protein_per_100g,
                        :carbs_per_100g, :fat_per_100g, :user_id)
                RETURNING {FOOD_COLUMNS};
                """
            ),
            {**payload.model_dump(), "user_id": current_user["id"]},
        ).mappings().one()
        conn.commit()
    except IntegrityError as exc:
        conn.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"You already have a food called {payload.name}.",
        ) from exc
    return dict(row)


# ---------------------------------------------------------------
# A day of eating
# ---------------------------------------------------------------
@router.get("/nutrition/days/{day}", response_model=NutritionDay)
def get_day(
    day: date,
    conn: Connection = Depends(get_connection),
    current_user: dict = Depends(get_current_user),
) -> dict:
    """Totals, targets and foods for one day.

    Never a 404. An unlogged day is an ordinary answer, and the screen
    still needs the targets to draw it.
    """
    return _load_day(conn, current_user["id"], day)


@router.post(
    "/nutrition/entries", response_model=NutritionDay, status_code=status.HTTP_201_CREATED
)
def add_entry(
    payload: NutritionEntryIn,
    conn: Connection = Depends(get_connection),
    current_user: dict = Depends(get_current_user),
) -> dict:
    """Log a food. Returns the whole day, so the screen needs one request."""
    user_id = current_user["id"]

    visible = conn.execute(
        text(
            """
            SELECT 1 FROM food_items
            WHERE id = :food_id
              AND (created_by_user_id IS NULL OR created_by_user_id = :user_id);
            """
        ),
        {"food_id": payload.food_item_id, "user_id": user_id},
    ).first()
    if visible is None:
        raise HTTPException(status_code=400, detail="That food is not in your list.")

    # Create the day if this is its first food, otherwise reuse it.
    # DO UPDATE rather than DO NOTHING: only an updated row is RETURNED,
    # and it also locks the row, so two foods logged at the same moment
    # recalculate one after the other instead of overwriting each other.
    log_id = conn.execute(
        text(
            """
            INSERT INTO nutrition_logs (user_id, logged_on)
            VALUES (:user_id, :day)
            ON CONFLICT (user_id, logged_on) DO UPDATE SET updated_at = now()
            RETURNING id;
            """
        ),
        {"user_id": user_id, "day": payload.logged_on},
    ).scalar_one()

    conn.execute(
        text(
            """
            INSERT INTO nutrition_entries (nutrition_log_id, food_item_id, quantity_g, meal)
            VALUES (:log_id, :food_id, :quantity_g, :meal);
            """
        ),
        {
            "log_id": log_id,
            "food_id": payload.food_item_id,
            "quantity_g": payload.quantity_g,
            "meal": payload.meal,
        },
    )
    _recalculate(conn, log_id)
    conn.commit()
    return _load_day(conn, user_id, payload.logged_on)


@router.delete("/nutrition/entries/{entry_id}", response_model=NutritionDay)
def remove_entry(
    entry_id: int,
    conn: Connection = Depends(get_connection),
    current_user: dict = Depends(get_current_user),
) -> dict:
    """Remove a food and return the day as it now stands."""
    # The ownership check and the delete are one statement, so there is no
    # moment between them. Someone else's entry looks exactly like a
    # missing one.
    row = conn.execute(
        text(
            """
            DELETE FROM nutrition_entries ne
            USING nutrition_logs nl
            WHERE ne.id = :entry_id
              AND nl.id = ne.nutrition_log_id
              AND nl.user_id = :user_id
            RETURNING nl.id AS log_id, nl.logged_on;
            """
        ),
        {"entry_id": entry_id, "user_id": current_user["id"]},
    ).mappings().first()
    if row is None:
        raise HTTPException(status_code=404, detail="That entry no longer exists.")

    _recalculate(conn, row["log_id"])
    conn.commit()
    return _load_day(conn, current_user["id"], row["logged_on"])


@router.put("/nutrition/targets", response_model=NutritionTargets)
def set_targets(
    payload: NutritionTargets,
    conn: Connection = Depends(get_connection),
    current_user: dict = Depends(get_current_user),
) -> dict:
    """Replace all four daily targets.

    PUT, not PATCH: the form shows all four at once, so an empty box means
    "no target" and has to be able to clear one.
    """
    conn.execute(
        text(
            """
            UPDATE users
            SET target_calories  = :calories,
                target_protein_g = :protein_g,
                target_carbs_g   = :carbs_g,
                target_fat_g     = :fat_g
            WHERE id = :user_id;
            """
        ),
        {**payload.model_dump(), "user_id": current_user["id"]},
    )
    conn.commit()
    return _load_targets(conn, current_user["id"])


# ---------------------------------------------------------------
# Bodyweight
# ---------------------------------------------------------------
@router.get("/bodyweight", response_model=list[BodyweightOut])
def list_bodyweight(
    until: date = Query(..., description="Last day to include"),
    days: int = Query(30, ge=1, le=366),
    conn: Connection = Depends(get_connection),
    current_user: dict = Depends(get_current_user),
) -> list[dict]:
    """Weigh-ins in the `days` up to and including `until`, oldest first.

    `until` comes from the client because the server runs on UTC. Its idea
    of today is already tomorrow for part of every evening in Vancouver.
    """
    rows = conn.execute(
        text(
            """
            SELECT measured_on, weight_kg FROM bodyweight_logs
            WHERE user_id = :user_id
              AND measured_on >  CAST(:until AS date) - CAST(:days AS int)
              AND measured_on <= :until
            ORDER BY measured_on;
            """
        ),
        {"user_id": current_user["id"], "until": until, "days": days},
    ).mappings().all()
    return [dict(row) for row in rows]


@router.put("/bodyweight", response_model=BodyweightOut)
def log_bodyweight(
    payload: BodyweightIn,
    conn: Connection = Depends(get_connection),
    current_user: dict = Depends(get_current_user),
) -> dict:
    """Record a weigh-in. A second one on the same day replaces the first."""
    row = conn.execute(
        text(
            """
            INSERT INTO bodyweight_logs (user_id, measured_on, weight_kg)
            VALUES (:user_id, :measured_on, :weight_kg)
            ON CONFLICT (user_id, measured_on) DO UPDATE SET weight_kg = EXCLUDED.weight_kg
            RETURNING measured_on, weight_kg;
            """
        ),
        {**payload.model_dump(), "user_id": current_user["id"]},
    ).mappings().one()
    conn.commit()
    return dict(row)
