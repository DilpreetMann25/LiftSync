"""Sync a user's Hevy workouts into LiftSync.

HEVY IS THE SOURCE OF TRUTH
---------------------------
Every sync walks the user's complete workout list and reconciles:

    new in Hevy                 -> create it
    updated_at changed          -> replace its exercises and sets
    unchanged                   -> skip, no writes
    missing from Hevy           -> delete it -- ONLY after every page
                                   was fetched successfully

Reconciling against the full list (rather than an "events since" feed)
is what makes deletions safe to detect: a workout absent from a
COMPLETE listing really was deleted. That's why everything runs inside
one transaction. If Hevy fails on page 7 of 19, the exception rolls back
every write, and the half-fetched list is never used to decide anything.

Only rows with source='hevy' are ever touched. Workouts logged by hand
in LiftSync are never updated or deleted by a sync.

CONCURRENCY
-----------
Two "Sync now" clicks would race to insert the same workouts. A Postgres
advisory lock, keyed on the user, lets the second one fail fast with a
clear message instead. It's held for the transaction and released
automatically at commit or rollback.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import text
from sqlalchemy.engine import Connection

from app.hevy.client import HevyAuthError, HevyNotFound, HevySource
from app.hevy.mapping import (
    GLOBAL_ALIASES,
    category_for,
    contributions_for,
    weight_is_assistance,
)

SOURCE = "hevy"
TWO_PLACES = Decimal("0.01")
NO_LOAD = Decimal("0.00")


class SyncInProgress(Exception):
    """Another sync for this user is already running."""


@dataclass
class SyncStats:
    workouts_created: int = 0
    workouts_updated: int = 0
    workouts_unchanged: int = 0
    workouts_deleted: int = 0
    workouts_skipped: int = 0
    sets_skipped: int = 0
    exercises_created: int = 0


def sync_user(conn: Connection, user_id: int, client: HevySource) -> dict[str, Any]:
    """Run one complete sync. Returns the run summary; raises on failure."""
    # Record the attempt in its OWN transaction first, so that if the
    # sync fails and rolls back, the record of the failure survives.
    run_id = conn.execute(
        text("INSERT INTO import_runs (user_id, source) VALUES (:user_id, :source) RETURNING id;"),
        {"user_id": user_id, "source": SOURCE},
    ).scalar_one()
    conn.commit()

    try:
        locked = conn.execute(
            text("SELECT pg_try_advisory_xact_lock(hashtext('hevy-sync'), CAST(:user_id AS integer));"),
            {"user_id": user_id},
        ).scalar_one()
        if not locked:
            raise SyncInProgress("A Hevy sync is already running for this account.")

        stats = _sync(conn, user_id, client, run_id)

        conn.execute(
            text(
                """
                UPDATE import_runs
                SET status = 'succeeded',
                    finished_at = now(),
                    workouts_created   = :workouts_created,
                    workouts_updated   = :workouts_updated,
                    workouts_unchanged = :workouts_unchanged,
                    workouts_deleted   = :workouts_deleted,
                    workouts_skipped   = :workouts_skipped,
                    sets_skipped       = :sets_skipped,
                    exercises_created  = :exercises_created
                WHERE id = :run_id;
                """
            ),
            {**asdict(stats), "run_id": run_id},
        )
        conn.execute(
            text(
                "UPDATE user_integrations SET last_synced_at = now() "
                "WHERE user_id = :user_id AND provider = :source;"
            ),
            {"user_id": user_id, "source": SOURCE},
        )
        # Everything above becomes visible at once, here -- or not at all.
        conn.commit()

    except Exception as exc:
        conn.rollback()
        conn.execute(
            text(
                "UPDATE import_runs SET status = 'failed', finished_at = now(), error = :error "
                "WHERE id = :run_id;"
            ),
            {"error": _describe(exc), "run_id": run_id},
        )
        conn.commit()
        raise

    return {"run_id": run_id, "status": "succeeded", **asdict(stats)}


def _describe(exc: Exception) -> str:
    if isinstance(exc, (SyncInProgress, HevyAuthError)):
        return str(exc)
    return f"{type(exc).__name__}: {exc}"[:500]


def _sync(conn: Connection, user_id: int, client: HevySource, run_id: int) -> SyncStats:
    stats = SyncStats()

    tz = ZoneInfo(
        conn.execute(
            text("SELECT timezone FROM users WHERE id = :user_id;"), {"user_id": user_id}
        ).scalar_one()
    )

    # What we already have from Hevy: external id -> (our id, version).
    existing: dict[str, tuple[int, datetime]] = {
        row.external_id: (row.id, row.external_updated_at)
        for row in conn.execute(
            text(
                "SELECT id, external_id, external_updated_at FROM workouts "
                "WHERE user_id = :user_id AND source = :source;"
            ),
            {"user_id": user_id, "source": SOURCE},
        )
    }

    exercise_cache: dict[str, tuple[int, bool]] = {}
    seen: set[str] = set()

    for workout in client.iter_workouts():
        hevy_id = workout["id"]
        seen.add(hevy_id)
        updated_at = _parse_timestamp(workout["updated_at"])
        current = existing.get(hevy_id)

        # Same version as last time -> nothing to do. This is what makes
        # the second sync of 184 workouts take seconds, not minutes.
        if current is not None and current[1] == updated_at:
            stats.workouts_unchanged += 1
            continue

        exercises = _importable_exercises(workout, stats)
        if not exercises:
            # Nothing LiftSync can store (e.g. a cardio-only day).
            stats.workouts_skipped += 1
            if current is not None:
                conn.execute(text("DELETE FROM workouts WHERE id = :id;"), {"id": current[0]})
                stats.workouts_deleted += 1
            continue

        workout_id = _save_workout_row(conn, user_id, workout, updated_at, tz, run_id, current)
        if current is None:
            stats.workouts_created += 1
        else:
            stats.workouts_updated += 1

        _save_exercises(conn, user_id, workout_id, exercises, client, exercise_cache, stats)

    # Only reached if iter_workouts() finished -- i.e. EVERY page arrived.
    # Anything we hold that Hevy no longer lists was deleted in Hevy.
    gone = [hevy_id for hevy_id in existing if hevy_id not in seen]
    if gone:
        conn.execute(
            text(
                "DELETE FROM workouts "
                "WHERE user_id = :user_id AND source = :source AND external_id = ANY(:ids);"
            ),
            {"user_id": user_id, "source": SOURCE, "ids": gone},
        )
        stats.workouts_deleted += len(gone)

    return stats


def _parse_timestamp(value: str) -> datetime:
    # Hevy mixes "+00:00" and "Z" suffixes; both mean UTC.
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def _to_kg(weight: float | None) -> Decimal:
    """Hevy's float kilograms -> two-decimal NUMERIC.

    Hevy stores 45 lb as 20.41168092460379 kg. Going through str() avoids
    importing float noise into Decimal; rounding to 0.01 kg is still far
    finer than any plate (it converts back to 45.0 lb for display).
    """
    if weight is None:
        return NO_LOAD  # bodyweight / reps-only exercise
    return Decimal(str(weight)).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)


def _importable_exercises(
    workout: dict[str, Any], stats: SyncStats
) -> list[tuple[dict[str, Any], list[dict[str, Any]]]]:
    """The parts of a Hevy workout LiftSync can store: weight x reps sets.

    Skipped (and counted): sets with no reps -- cardio, timed holds,
    distance work -- and negative weights.
    """
    result = []
    for exercise in sorted(workout.get("exercises") or [], key=lambda e: e.get("index", 0)):
        sets = []
        for hevy_set in sorted(exercise.get("sets") or [], key=lambda s: s.get("index", 0)):
            reps = hevy_set.get("reps")
            weight = hevy_set.get("weight_kg")
            if not reps or reps <= 0 or (weight is not None and weight < 0):
                stats.sets_skipped += 1
                continue

            rpe = hevy_set.get("rpe")
            sets.append(
                {
                    "weight_kg": _to_kg(weight),
                    "assistance_kg": NO_LOAD,
                    "reps": int(reps),
                    "rpe": rpe if rpe is not None and 1 <= rpe <= 10 else None,
                    # failure and dropset sets are working sets, which is
                    # exactly how the analytics already treat them.
                    "is_warmup": hevy_set.get("type") == "warmup",
                }
            )
        if sets:
            result.append((exercise, sets))
    return result


def _save_workout_row(
    conn: Connection,
    user_id: int,
    workout: dict[str, Any],
    updated_at: datetime,
    tz: ZoneInfo,
    run_id: int,
    current: tuple[int, datetime] | None,
) -> int:
    started_at = _parse_timestamp(workout["start_time"])
    ended_at = _parse_timestamp(workout["end_time"]) if workout.get("end_time") else None
    if ended_at is not None and ended_at < started_at:
        ended_at = None  # would violate workouts_time_order

    fields = {
        # The training DAY in the lifter's own time zone, not UTC's.
        "performed_on": started_at.astimezone(tz).date(),
        "started_at": started_at,
        "ended_at": ended_at,
        "title": workout.get("title") or None,
        "notes": workout.get("description") or None,
        "external_updated_at": updated_at,
    }

    if current is None:
        return conn.execute(
            text(
                """
                INSERT INTO workouts
                    (user_id, performed_on, started_at, ended_at, title, notes,
                     source, external_id, external_updated_at, import_run_id)
                VALUES
                    (:user_id, :performed_on, :started_at, :ended_at, :title, :notes,
                     :source, :external_id, :external_updated_at, :run_id)
                RETURNING id;
                """
            ),
            {
                **fields,
                "user_id": user_id,
                "source": SOURCE,
                "external_id": workout["id"],
                "run_id": run_id,
            },
        ).scalar_one()

    workout_id = current[0]
    conn.execute(
        text(
            """
            UPDATE workouts
            SET performed_on = :performed_on, started_at = :started_at,
                ended_at = :ended_at, title = :title, notes = :notes,
                external_updated_at = :external_updated_at
            WHERE id = :workout_id;
            """
        ),
        {**fields, "workout_id": workout_id},
    )
    # Replace the contents wholesale. Diffing set-by-set would be more
    # code and more ways to be subtly wrong; ON DELETE CASCADE clears the
    # sets along with their workout_exercises.
    conn.execute(
        text("DELETE FROM workout_exercises WHERE workout_id = :workout_id;"),
        {"workout_id": workout_id},
    )
    return workout_id


def _save_exercises(
    conn: Connection,
    user_id: int,
    workout_id: int,
    exercises: list[tuple[dict[str, Any], list[dict[str, Any]]]],
    client: HevySource,
    cache: dict[str, tuple[int, bool]],
    stats: SyncStats,
) -> None:
    # Hevy's superset ids -> LiftSync's small per-workout group numbers.
    superset_groups: dict[Any, int] = {}

    for order_index, (exercise, sets) in enumerate(exercises):
        exercise_id, assisted = _resolve_exercise(conn, user_id, exercise, client, cache, stats)
        if assisted:
            # Hevy's one weight column means "help" here. Move it across,
            # so weight_kg never holds a number where bigger is easier.
            sets = [{**s, "weight_kg": NO_LOAD, "assistance_kg": s["weight_kg"]} for s in sets]

        superset_id = exercise.get("superset_id")
        group = None
        if superset_id is not None:
            group = superset_groups.setdefault(superset_id, len(superset_groups))

        we_id = conn.execute(
            text(
                """
                INSERT INTO workout_exercises
                    (workout_id, exercise_id, order_index, superset_group, notes)
                VALUES (:workout_id, :exercise_id, :order_index, :superset_group, :notes)
                RETURNING id;
                """
            ),
            {
                "workout_id": workout_id,
                "exercise_id": exercise_id,
                "order_index": order_index,
                "superset_group": group,
                "notes": exercise.get("notes") or None,
            },
        ).scalar_one()

        # One round trip for all of this exercise's sets, not one per set.
        conn.execute(
            text(
                """
                INSERT INTO sets
                    (workout_exercise_id, set_number, weight_kg, assistance_kg,
                     reps, rpe, is_warmup)
                VALUES (:we_id, :set_number, :weight_kg, :assistance_kg,
                        :reps, :rpe, :is_warmup);
                """
            ),
            [{"we_id": we_id, "set_number": n, **s} for n, s in enumerate(sets, start=1)],
        )


def _resolve_exercise(
    conn: Connection,
    user_id: int,
    exercise: dict[str, Any],
    client: HevySource,
    cache: dict[str, tuple[int, bool]],
    stats: SyncStats,
) -> tuple[int, bool]:
    """Hevy exercise template id -> (LiftSync exercise id, is it assisted).

    Looked up in three places, cheapest first: this run's cache, the
    saved exercise_links, and only then the Hevy API. Each template is
    fetched from Hevy once, ever -- after that the link answers.
    """
    template_id = exercise["exercise_template_id"]
    if template_id in cache:
        return cache[template_id]

    linked = conn.execute(
        text(
            "SELECT exercise_id, external_type FROM exercise_links "
            "WHERE user_id = :user_id AND source = :source AND external_id = :template_id;"
        ),
        {"user_id": user_id, "source": SOURCE, "template_id": template_id},
    ).first()
    if linked is not None and linked.external_type is not None:
        cache[template_id] = (linked.exercise_id, weight_is_assistance(linked.external_type))
        return cache[template_id]

    try:
        template = client.get_exercise_template(template_id)
    except HevyNotFound:
        # e.g. a custom exercise since deleted in Hevy. Keep the sets;
        # with no muscle data it will be flagged for review.
        template = {"primary_muscle_group": None, "secondary_muscle_groups": []}

    # "unknown", not NULL: NULL means "never asked", and a deleted
    # exercise would then be looked up again on every sync.
    hevy_type = template.get("type") or "unknown"

    if linked is not None:
        # Linked before migration 0005, which is when the type started
        # being saved. Keep the link and its muscle mapping; add the type.
        conn.execute(
            text(
                "UPDATE exercise_links SET external_type = :hevy_type "
                "WHERE user_id = :user_id AND source = :source AND external_id = :template_id;"
            ),
            {
                "hevy_type": hevy_type,
                "user_id": user_id,
                "source": SOURCE,
                "template_id": template_id,
            },
        )
        cache[template_id] = (linked.exercise_id, weight_is_assistance(hevy_type))
        return cache[template_id]

    title = (template.get("title") or exercise.get("title") or f"Hevy exercise {template_id}").strip()
    exercise_id, needs_review = _match_or_create(conn, user_id, {**template, "title": title}, stats)

    conn.execute(
        text(
            """
            INSERT INTO exercise_links
                (user_id, source, external_id, external_title, external_type,
                 exercise_id, needs_review)
            VALUES (:user_id, :source, :template_id, :title, :hevy_type,
                    :exercise_id, :needs_review);
            """
        ),
        {
            "user_id": user_id,
            "source": SOURCE,
            "template_id": template_id,
            "title": title,
            "hevy_type": hevy_type,
            "exercise_id": exercise_id,
            "needs_review": needs_review,
        },
    )
    cache[template_id] = (exercise_id, weight_is_assistance(hevy_type))
    return cache[template_id]


def _match_or_create(
    conn: Connection, user_id: int, template: dict[str, Any], stats: SyncStats
) -> tuple[int, bool]:
    title = template["title"]

    # 1. One of LiftSync's built-in lifts? Use it, and its hand-tuned
    #    muscle contributions.
    alias = GLOBAL_ALIASES.get(title)
    if alias:
        global_id = conn.execute(
            text(
                "SELECT id FROM exercises "
                "WHERE created_by_user_id IS NULL AND lower(name) = lower(:name);"
            ),
            {"name": alias},
        ).scalar_one_or_none()
        if global_id is not None:
            return global_id, False

    # 2. A custom exercise of this user's with the same name already?
    existing = conn.execute(
        text(
            """
            SELECT e.id, COUNT(emg.muscle_group_id) AS mapped
            FROM exercises e
            LEFT JOIN exercise_muscle_groups emg ON emg.exercise_id = e.id
            WHERE e.created_by_user_id = :user_id AND lower(e.name) = lower(:name)
            GROUP BY e.id;
            """
        ),
        {"user_id": user_id, "name": title},
    ).first()
    if existing is not None:
        return existing.id, existing.mapped == 0

    # 3. Otherwise create one, with muscles derived from Hevy's groups.
    contributions, needs_review = contributions_for(template)
    new_id = conn.execute(
        text(
            """
            INSERT INTO exercises (name, category, equipment, created_by_user_id)
            VALUES (:name, CAST(:category AS exercise_category), :equipment, :user_id)
            RETURNING id;
            """
        ),
        {
            "name": title,
            "category": category_for(template),
            "equipment": template.get("equipment"),
            "user_id": user_id,
        },
    ).scalar_one()

    if contributions:
        conn.execute(
            text(
                """
                INSERT INTO exercise_muscle_groups (exercise_id, muscle_group_id, contribution)
                SELECT :exercise_id, id, :contribution FROM muscle_groups WHERE name = :muscle;
                """
            ),
            [
                {"exercise_id": new_id, "muscle": muscle, "contribution": weight}
                for muscle, weight in contributions.items()
            ],
        )

    stats.exercises_created += 1
    return new_id, needs_review
