"""Exercise analytics endpoints.

A "router" groups related endpoints into their own file. Without it,
main.py becomes a 2000-line dumping ground. main.py imports this and
registers it with app.include_router().
"""

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import text
from sqlalchemy.engine import Connection
from sqlalchemy.exc import IntegrityError

from app.db import get_connection
from app.dependencies import get_current_user, get_optional_user
from app.schemas import ExerciseIn, ExerciseOut, LastTime, VolumePoint

# prefix is prepended to every path below, so the route defined as
# "/{exercise_id}/volume" is served at
# /api/v1/exercises/{exercise_id}/volume
router = APIRouter(prefix="/api/v1/exercises", tags=["exercises"])

# Whether exercise `e` is one where the machine takes weight off you. Only
# Hevy tells us that, and it is kept with the link to Hevy's exercise.
# Must match weight_is_assistance() in app/hevy/mapping.py.
IS_ASSISTED = """
    EXISTS (
        SELECT 1 FROM exercise_links l
        WHERE l.exercise_id = e.id AND l.user_id = :user_id
          AND l.external_type LIKE '%assisted%'
    )
"""


def require_exercises(conn: Connection, user_id: int, exercise_ids: set[int]) -> None:
    """Refuse the request unless this user may use every exercise in it.

    One query for all of them, and the visibility rule lives here: a
    built-in exercise or your own, never someone else's.
    """
    allowed = set(
        conn.execute(
            text(
                """
                SELECT id FROM exercises
                WHERE id = ANY(:ids)
                  AND (created_by_user_id IS NULL OR created_by_user_id = :user_id);
                """
            ),
            {"ids": list(exercise_ids), "user_id": user_id},
        ).scalars().all()
    )
    if unknown := exercise_ids - allowed:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unknown or inaccessible exercise ids: {sorted(unknown)}",
        )


@router.get("", response_model=list[ExerciseOut])
def list_exercises(
    conn: Connection = Depends(get_connection),
    current_user: dict | None = Depends(get_optional_user),
) -> list[dict]:
    """Every global exercise -- plus your own custom ones if signed in.

    Custom exercises include everything a Hevy sync created. Without
    them, imported lifts would be invisible in the Progress picker.

    `response_model=list[ExerciseOut]` is the new part. FastAPI now:
      1. validates every row against ExerciseOut before sending it,
      2. drops any column not declared there,
      3. publishes the shape in /docs and /openapi.json.

    Point 2 is a security feature, not a convenience. When this table
    eventually holds columns you do not want public, forgetting to
    strip them is no longer possible -- anything undeclared simply
    does not go out.

    .mappings() makes each row behave like a dict rather than a tuple,
    which is what Pydantic validates against.
    """
    rows = conn.execute(
        text(
            f"""
            SELECT e.id, e.name, e.category::text AS category, e.equipment,
                   e.created_by_user_id IS NOT NULL AS is_custom,
                   {IS_ASSISTED} AS is_assisted
            FROM exercises e
            WHERE e.created_by_user_id IS NULL
               OR e.created_by_user_id = :user_id
            ORDER BY e.name;
            """
        ),
        # Anonymous: user_id is NULL, and "= NULL" is never true, so
        # only global exercises come back.
        {"user_id": current_user["id"] if current_user else None},
    ).mappings().all()

    return [dict(row) for row in rows]


@router.post("", response_model=ExerciseOut, status_code=status.HTTP_201_CREATED)
def create_exercise(
    payload: ExerciseIn,
    conn: Connection = Depends(get_connection),
    current_user: dict = Depends(get_current_user),
) -> dict:
    """Add an exercise only you can see."""
    user_id = current_user["id"]
    taken = HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail=f"There's already an exercise called {payload.name}.",
    )

    # The unique index covers your own names. A built-in one with the same
    # name is allowed by the database but would be impossible to tell apart
    # in a list.
    if conn.execute(
        text(
            "SELECT 1 FROM exercises "
            "WHERE created_by_user_id IS NULL AND lower(name) = lower(:name);"
        ),
        {"name": payload.name},
    ).first():
        raise taken

    others = [m for m in dict.fromkeys(payload.other_muscles) if m != payload.main_muscle]
    try:
        exercise = conn.execute(
            text(
                """
                INSERT INTO exercises (name, category, equipment, created_by_user_id)
                VALUES (:name, CAST(:category AS exercise_category), :equipment, :user_id)
                RETURNING id, name, category::text AS category, equipment, true AS is_custom;
                """
            ),
            {
                "name": payload.name,
                # More than one muscle is what "compound" means. Plateaus are
                # judged on a longer clock for isolation lifts, so it matters.
                "category": "compound" if others else "isolation",
                "equipment": payload.equipment,
                "user_id": user_id,
            },
        ).mappings().one()
    except IntegrityError as exc:
        conn.rollback()
        raise taken from exc

    # 100% to the main muscle and 50% to the others: the same rule of thumb
    # the Hevy import uses when it has to guess.
    for muscle, contribution in [(payload.main_muscle, 1.0), *((m, 0.5) for m in others)]:
        saved = conn.execute(
            text(
                """
                INSERT INTO exercise_muscle_groups (exercise_id, muscle_group_id, contribution)
                SELECT :exercise_id, id, :contribution FROM muscle_groups WHERE name = :muscle;
                """
            ),
            {"exercise_id": exercise["id"], "muscle": muscle, "contribution": contribution},
        )
        if saved.rowcount == 0:
            conn.rollback()  # takes the exercise back out too
            raise HTTPException(status_code=422, detail=f"Unknown muscle: {muscle}")

    conn.commit()
    return dict(exercise)


@router.get("/muscles", response_model=list[str])
def list_muscles(conn: Connection = Depends(get_connection)) -> list[str]:
    """Muscle names, for the form that adds an exercise."""
    return list(conn.execute(text("SELECT name FROM muscle_groups ORDER BY id;")).scalars())


@router.get("/last-time", response_model=list[LastTime])
def last_time(
    ids: list[int] = Query(..., max_length=60),
    conn: Connection = Depends(get_connection),
    current_user: dict = Depends(get_current_user),
) -> list[dict]:
    """The sets from the most recent session of each exercise asked for.

    This is what a lifter actually wants to know between sets: not a chart,
    just "what did I do last time". Exercises never trained are left out.
    """
    rows = conn.execute(
        text(
            """
            WITH latest AS (
                -- DISTINCT ON keeps the first row per exercise after sorting,
                -- so sorting newest first keeps the newest.
                SELECT DISTINCT ON (we.exercise_id)
                       we.exercise_id, we.id AS workout_exercise_id, w.performed_on
                FROM workout_exercises we
                JOIN workouts w ON w.id = we.workout_id
                WHERE w.user_id = :user_id
                  AND we.exercise_id = ANY(:ids)
                  AND EXISTS (SELECT 1 FROM sets s WHERE s.workout_exercise_id = we.id)
                ORDER BY we.exercise_id, w.performed_on DESC, w.id DESC, we.order_index
            )
            SELECT l.exercise_id, l.performed_on,
                   -- One of the two is always zero.
                   s.weight_kg + s.assistance_kg AS load_kg,
                   s.reps, s.is_warmup
            FROM latest l
            JOIN sets s ON s.workout_exercise_id = l.workout_exercise_id
            ORDER BY l.exercise_id, s.set_number;
            """
        ),
        {"user_id": current_user["id"], "ids": ids},
    ).mappings().all()

    by_exercise: dict[int, dict] = {}
    for row in rows:
        entry = by_exercise.setdefault(
            row["exercise_id"],
            {"exercise_id": row["exercise_id"], "performed_on": row["performed_on"], "sets": []},
        )
        entry["sets"].append(row)
    return list(by_exercise.values())


@router.get("/{exercise_id}/volume", response_model=list[VolumePoint])
def exercise_volume(
    exercise_id: int,
    weeks: int = Query(8, ge=1, le=52, description="How far back to look"),
    conn: Connection = Depends(get_connection),
    current_user: dict = Depends(get_current_user),
) -> list[dict]:
    """Per-session working volume for one exercise, for the logged-in user.

    Warmup sets are excluded. Volume is weight x reps summed across
    every working set in the session.
    """
    # NOTE ON :placeholders -- never build SQL with f-strings.
    # f"... WHERE exercise_id = {exercise_id}" would let an attacker
    # close the quote and append their own SQL (`x'; DROP TABLE users; --`).
    # With placeholders the query and the values travel to Postgres
    # separately: Postgres parses the query first, then slots the
    # values in as data, so a value can never become executable SQL.
    # Rule with no exceptions: values go in the params dict below.
    sql = text(
        """
        SELECT performed_on,
               SUM(volume_kg) AS session_volume,
               MAX(weight_kg) AS top_weight
        FROM v_set_details
        WHERE exercise_id = :exercise_id
          AND user_id = :user_id
          AND performed_on >= CURRENT_DATE - make_interval(weeks => :weeks)
          AND is_warmup = false
        GROUP BY performed_on
        ORDER BY performed_on;
        """
    )

    rows = conn.execute(
        sql,
        {
            "exercise_id": exercise_id,
            "weeks": weeks,
            # The scoping that makes this endpoint safe. Without it,
            # any logged-in user could read every other user's
            # training history.
            "user_id": current_user["id"],
        },
    ).mappings().all()

    if not rows:
        # Returning [] would be ambiguous: no data, or no such exercise?
        # 404 says clearly "that thing does not exist".
        raise HTTPException(
            status_code=404,
            detail=f"No volume data for exercise {exercise_id} in the last {weeks} weeks.",
        )

    return [dict(row) for row in rows]
