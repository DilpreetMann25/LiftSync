"""Hevy integration endpoints: connect, status, sync, review, disconnect.

The API key comes in exactly once, in PUT, and never goes out again --
no response model here has a field that could hold it.
"""

import logging
from collections.abc import Callable
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import text
from sqlalchemy.engine import Connection

from app.crypto import decrypt_secret, encrypt_secret
from app.db import get_connection
from app.dependencies import get_current_user
from app.hevy.client import HevyAuthError, HevyClient, HevyError, HevySource
from app.hevy.sync import SOURCE, SyncInProgress, sync_user
from app.schemas import HevyConnect, HevyStatus, ReviewItem, SyncRunOut

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1/integrations/hevy", tags=["integrations"])

HevyFactory = Callable[[str], HevySource]


def hevy_client_factory() -> HevyFactory:
    """Builds a Hevy client from an API key.

    A dependency, so tests can swap in a fake via
    app.dependency_overrides -- the same seam as the coach's
    provider_dependency.
    """
    return HevyClient


def _close(client: Any) -> None:
    close = getattr(client, "close", None)
    if callable(close):
        close()


def _status(conn: Connection, user_id: int) -> dict[str, Any]:
    integration = conn.execute(
        text(
            "SELECT created_at, last_synced_at FROM user_integrations "
            "WHERE user_id = :user_id AND provider = :source;"
        ),
        {"user_id": user_id, "source": SOURCE},
    ).mappings().first()

    if integration is None:
        return {"connected": False}

    last_run = conn.execute(
        text(
            """
            SELECT id AS run_id, status, started_at, finished_at,
                   workouts_created, workouts_updated, workouts_unchanged,
                   workouts_deleted, workouts_skipped, sets_skipped,
                   exercises_created, error
            FROM import_runs
            WHERE user_id = :user_id AND source = :source
            ORDER BY started_at DESC, id DESC
            LIMIT 1;
            """
        ),
        {"user_id": user_id, "source": SOURCE},
    ).mappings().first()

    needing_review = conn.execute(
        text(
            "SELECT COUNT(*) FROM exercise_links "
            "WHERE user_id = :user_id AND source = :source AND needs_review;"
        ),
        {"user_id": user_id, "source": SOURCE},
    ).scalar_one()

    return {
        "connected": True,
        "connected_at": integration["created_at"],
        "last_synced_at": integration["last_synced_at"],
        "exercises_needing_review": needing_review,
        "last_run": dict(last_run) if last_run else None,
    }


@router.get("", response_model=HevyStatus)
def hevy_status(
    conn: Connection = Depends(get_connection),
    current_user: dict = Depends(get_current_user),
) -> dict:
    """Is Hevy connected, when did it last sync, and how did that go?"""
    return _status(conn, current_user["id"])


@router.put("", response_model=HevyStatus)
def connect_hevy(
    payload: HevyConnect,
    conn: Connection = Depends(get_connection),
    current_user: dict = Depends(get_current_user),
    make_client: HevyFactory = Depends(hevy_client_factory),
) -> dict:
    """Save a Hevy API key -- after proving it works.

    The key is tested against Hevy BEFORE it's stored, so a typo fails
    here with a clear message instead of at the first sync. Then it's
    encrypted and saved; reconnecting replaces the old key.
    """
    client = make_client(payload.api_key)
    try:
        workouts_in_hevy = client.check_key()
    except HevyAuthError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Hevy rejected that API key. Check it in Hevy → Settings → Developer.",
        )
    except HevyError as exc:
        logger.warning("Hevy key check failed: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Couldn't reach Hevy to check the key. Try again shortly.",
        ) from exc
    finally:
        _close(client)

    try:
        encrypted = encrypt_secret(payload.api_key)
    except RuntimeError as exc:
        # FIELD_ENCRYPTION_KEY missing. Refuse rather than store the key
        # in plain text "just for now".
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Integrations aren't configured on this server.",
        ) from exc

    conn.execute(
        text(
            """
            INSERT INTO user_integrations (user_id, provider, api_key_encrypted)
            VALUES (:user_id, :source, :encrypted)
            ON CONFLICT (user_id, provider)
            DO UPDATE SET api_key_encrypted = EXCLUDED.api_key_encrypted;
            """
        ),
        {"user_id": current_user["id"], "source": SOURCE, "encrypted": encrypted},
    )
    conn.commit()

    return {**_status(conn, current_user["id"]), "workouts_in_hevy": workouts_in_hevy}


@router.post("/sync", response_model=SyncRunOut)
def run_sync(
    conn: Connection = Depends(get_connection),
    current_user: dict = Depends(get_current_user),
    make_client: HevyFactory = Depends(hevy_client_factory),
) -> dict:
    """Pull everything from Hevy and reconcile.

    Synchronous for now: a full sync of a few hundred workouts takes
    seconds, well inside Nginx's 120s timeout. If it ever gets slow, the
    fix is a background job with this endpoint returning the run id.
    """
    stored = conn.execute(
        text(
            "SELECT api_key_encrypted FROM user_integrations "
            "WHERE user_id = :user_id AND provider = :source;"
        ),
        {"user_id": current_user["id"], "source": SOURCE},
    ).scalar_one_or_none()

    if stored is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Hevy isn't connected.")

    try:
        api_key = decrypt_secret(stored)
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="The saved Hevy key can't be read. Reconnect Hevy.",
        ) from exc

    client = make_client(api_key)
    try:
        return sync_user(conn, current_user["id"], client)
    except SyncInProgress:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="A sync is already running.")
    except HevyAuthError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Hevy rejected the saved API key. Reconnect Hevy with a new one.",
        )
    except HevyError as exc:
        logger.warning("Hevy sync failed: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            # True, and worth saying: the transaction rolled back.
            detail="Hevy didn't respond properly, so nothing was changed. Try again shortly.",
        ) from exc
    finally:
        _close(client)


@router.get("/review", response_model=list[ReviewItem])
def exercises_to_review(
    conn: Connection = Depends(get_connection),
    current_user: dict = Depends(get_current_user),
) -> list[dict]:
    """Imported exercises whose muscle mapping was a guess.

    json_agg folds each exercise's muscle rows into one JSON array, so
    the whole list comes back in a single query rather than one query
    per exercise -- the N+1 problem again, avoided in SQL this time.
    """
    rows = conn.execute(
        text(
            """
            SELECT l.exercise_id,
                   e.name             AS exercise_name,
                   l.external_title   AS hevy_title,
                   e.category::text   AS category,
                   COALESCE(
                       json_agg(
                           json_build_object('muscle_group', m.name,
                                             'contribution', emg.contribution)
                           ORDER BY emg.contribution DESC, m.name
                       ) FILTER (WHERE m.id IS NOT NULL),
                       '[]'::json
                   ) AS muscles
            FROM exercise_links l
            JOIN exercises e                 ON e.id = l.exercise_id
            LEFT JOIN exercise_muscle_groups emg ON emg.exercise_id = e.id
            LEFT JOIN muscle_groups m        ON m.id = emg.muscle_group_id
            WHERE l.user_id = :user_id AND l.source = :source AND l.needs_review
            GROUP BY l.exercise_id, e.name, l.external_title, e.category
            ORDER BY e.name;
            """
        ),
        {"user_id": current_user["id"], "source": SOURCE},
    ).mappings().all()
    return [dict(row) for row in rows]


@router.delete("", status_code=status.HTTP_204_NO_CONTENT)
def disconnect_hevy(
    delete_imported: bool = Query(False, description="Also delete every workout imported from Hevy"),
    conn: Connection = Depends(get_connection),
    current_user: dict = Depends(get_current_user),
) -> None:
    """Forget the API key. Imported workouts stay unless you ask otherwise."""
    params = {"user_id": current_user["id"], "source": SOURCE}
    conn.execute(
        text("DELETE FROM user_integrations WHERE user_id = :user_id AND provider = :source;"),
        params,
    )
    if delete_imported:
        conn.execute(
            text("DELETE FROM workouts WHERE user_id = :user_id AND source = :source;"), params
        )
        conn.execute(
            text("DELETE FROM exercise_links WHERE user_id = :user_id AND source = :source;"), params
        )
    conn.commit()
