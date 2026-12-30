"""Routines — workouts you plan once and repeat.

A routine is saved whole, never piece by piece. The editor holds the
entire thing, so "here is what it should look like now" is one request
that either works or doesn't. Endpoints for adding a set, moving an
exercise and so on would be a dozen ways to end up half-saved.
"""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import text
from sqlalchemy.engine import Connection

from app.db import get_connection
from app.dependencies import get_current_user
from app.routers.exercises import IS_ASSISTED, require_exercises
from app.schemas import RoutineIn, RoutineOut

router = APIRouter(prefix="/api/v1/routines", tags=["routines"])


def _load(conn: Connection, user_id: int, routine_id: int | None = None) -> list[dict]:
    """The user's routines, fully nested. All of them, or just one."""
    routines = conn.execute(
        text(
            """
            SELECT r.id, r.name, MAX(w.performed_on) AS last_performed_on
            FROM routines r
            LEFT JOIN workouts w ON w.routine_id = r.id
            WHERE r.user_id = :user_id
              AND (CAST(:routine_id AS bigint) IS NULL OR r.id = :routine_id)
            GROUP BY r.id
            ORDER BY r.created_at, r.id;
            """
        ),
        {"user_id": user_id, "routine_id": routine_id},
    ).mappings().all()

    rows = conn.execute(
        text(
            f"""
            SELECT re.routine_id, re.id AS routine_exercise_id, re.exercise_id,
                   e.name AS exercise_name, e.equipment, {IS_ASSISTED} AS is_assisted,
                   re.rest_seconds, rs.load_kg, rs.reps, rs.is_warmup
            FROM routine_exercises re
            JOIN exercises e     ON e.id = re.exercise_id
            JOIN routine_sets rs ON rs.routine_exercise_id = re.id
            WHERE re.routine_id = ANY(:ids)
            ORDER BY re.routine_id, re.order_index, rs.set_number;
            """
        ),
        {"ids": [r["id"] for r in routines], "user_id": user_id},
    ).mappings().all()

    # Flat rows -> nested, the same way workouts are assembled.
    nested = {r["id"]: {**r, "exercises": []} for r in routines}
    seen: dict[int, dict] = {}
    for row in rows:
        exercise = seen.get(row["routine_exercise_id"])
        if exercise is None:
            exercise = {**row, "sets": []}
            seen[row["routine_exercise_id"]] = exercise
            nested[row["routine_id"]]["exercises"].append(exercise)
        exercise["sets"].append(
            {"load_kg": row["load_kg"], "reps": row["reps"], "is_warmup": row["is_warmup"]}
        )
    return list(nested.values())


def _save_contents(conn: Connection, routine_id: int, payload: RoutineIn) -> None:
    for order_index, exercise in enumerate(payload.exercises):
        routine_exercise_id = conn.execute(
            text(
                """
                INSERT INTO routine_exercises (routine_id, exercise_id, order_index, rest_seconds)
                VALUES (:routine_id, :exercise_id, :order_index, :rest_seconds)
                RETURNING id;
                """
            ),
            {
                "routine_id": routine_id,
                "exercise_id": exercise.exercise_id,
                "order_index": order_index,
                "rest_seconds": exercise.rest_seconds,
            },
        ).scalar_one()
        conn.execute(
            text(
                """
                INSERT INTO routine_sets
                    (routine_exercise_id, set_number, load_kg, reps, is_warmup)
                VALUES (:routine_exercise_id, :set_number, :load_kg, :reps, :is_warmup);
                """
            ),
            [
                {"routine_exercise_id": routine_exercise_id, "set_number": n, **s.model_dump()}
                for n, s in enumerate(exercise.sets, start=1)
            ],
        )


@router.get("", response_model=list[RoutineOut])
def list_routines(
    conn: Connection = Depends(get_connection),
    current_user: dict = Depends(get_current_user),
) -> list[dict]:
    return _load(conn, current_user["id"])


@router.post("", response_model=RoutineOut, status_code=status.HTTP_201_CREATED)
def create_routine(
    payload: RoutineIn,
    conn: Connection = Depends(get_connection),
    current_user: dict = Depends(get_current_user),
) -> dict:
    user_id = current_user["id"]
    require_exercises(conn, user_id, {e.exercise_id for e in payload.exercises})
    routine_id = conn.execute(
        text("INSERT INTO routines (user_id, name) VALUES (:user_id, :name) RETURNING id;"),
        {"user_id": user_id, "name": payload.name},
    ).scalar_one()
    _save_contents(conn, routine_id, payload)
    conn.commit()
    return _load(conn, user_id, routine_id)[0]


@router.put("/{routine_id}", response_model=RoutineOut)
def replace_routine(
    routine_id: int,
    payload: RoutineIn,
    conn: Connection = Depends(get_connection),
    current_user: dict = Depends(get_current_user),
) -> dict:
    user_id = current_user["id"]
    require_exercises(conn, user_id, {e.exercise_id for e in payload.exercises})

    # The UPDATE is also the ownership check, and it locks the row, so two
    # saves at once can't interleave their exercises.
    updated = conn.execute(
        text("UPDATE routines SET name = :name WHERE id = :id AND user_id = :user_id;"),
        {"id": routine_id, "user_id": user_id, "name": payload.name},
    )
    if updated.rowcount == 0:
        raise HTTPException(status_code=404, detail="That routine no longer exists.")

    # Out with the old, in with the new, in one transaction. Nobody can ever
    # see the moment in between.
    conn.execute(
        text("DELETE FROM routine_exercises WHERE routine_id = :id;"), {"id": routine_id}
    )
    _save_contents(conn, routine_id, payload)
    conn.commit()
    return _load(conn, user_id, routine_id)[0]


@router.delete("/{routine_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_routine(
    routine_id: int,
    conn: Connection = Depends(get_connection),
    current_user: dict = Depends(get_current_user),
) -> None:
    """Delete the plan. Workouts done from it stay."""
    result = conn.execute(
        text("DELETE FROM routines WHERE id = :id AND user_id = :user_id;"),
        {"id": routine_id, "user_id": current_user["id"]},
    )
    conn.commit()
    if result.rowcount == 0:
        raise HTTPException(status_code=404, detail="That routine no longer exists.")
