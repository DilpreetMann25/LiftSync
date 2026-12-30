"""Tests for routines, live workouts, and the exercises people add."""

from datetime import datetime, timedelta, timezone
from uuid import uuid4

import jwt
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app import security
from app.config import JWT_ALGORITHM, JWT_SECRET_KEY
from app.db import engine


def routine(name: str, *exercises: tuple[int, list[dict]], rest: int = 120) -> dict:
    return {
        "name": name,
        "exercises": [
            {"exercise_id": eid, "rest_seconds": rest, "sets": sets} for eid, sets in exercises
        ],
    }


def workout(exercise_id: int, **extra) -> dict:
    return {
        "performed_on": "2026-12-01",
        "exercises": [{"exercise_id": exercise_id, "sets": [{"weight_kg": 80, "reps": 5}]}],
        **extra,
    }


@pytest.fixture
def stranger(client: TestClient) -> dict[str, str]:
    credentials = {"email": "stranger@example.com", "password": "other-password-123"}
    client.post("/api/v1/auth/register", json={**credentials, "display_name": "Stranger"})
    token = client.post(
        "/api/v1/auth/login",
        data={"username": credentials["email"], "password": credentials["password"]},
    ).json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


# ---------------------------------------------------------------
# Routines
# ---------------------------------------------------------------
def test_a_routine_comes_back_as_it_was_saved(
    client: TestClient, auth_headers: dict, exercise_ids: dict
) -> None:
    bench, press = exercise_ids["Barbell Bench Press"], exercise_ids["Overhead Press"]
    sets = [
        {"load_kg": 40, "reps": 8, "is_warmup": True},
        {"load_kg": None, "reps": 5, "is_warmup": False},
    ]
    response = client.post(
        "/api/v1/routines",
        json=routine("  Push  ", (press, sets), (bench, sets), rest=180),
        headers=auth_headers,
    )

    assert response.status_code == 201, response.text
    body = client.get("/api/v1/routines", headers=auth_headers).json()[0]
    assert body["name"] == "Push"
    assert [e["exercise_name"] for e in body["exercises"]] == [
        "Overhead Press", "Barbell Bench Press",
    ]
    assert body["exercises"][0]["sets"] == sets
    assert body["exercises"][0]["rest_seconds"] == 180
    assert body["last_performed_on"] is None


def test_saving_replaces_everything_in_it(
    client: TestClient, auth_headers: dict, exercise_ids: dict
) -> None:
    bench, press = exercise_ids["Barbell Bench Press"], exercise_ids["Overhead Press"]
    created = client.post(
        "/api/v1/routines",
        json=routine("Push", (bench, [{"reps": 5}, {"reps": 5}])),
        headers=auth_headers,
    ).json()

    body = client.put(
        f"/api/v1/routines/{created['id']}",
        json=routine("Push B", (press, [{"reps": 8}])),
        headers=auth_headers,
    ).json()

    assert body["name"] == "Push B"
    assert [(e["exercise_name"], len(e["sets"])) for e in body["exercises"]] == [
        ("Overhead Press", 1)
    ]


def test_routines_are_private(
    client: TestClient, auth_headers: dict, stranger: dict, exercise_ids: dict
) -> None:
    payload = routine("Push", (exercise_ids["Barbell Bench Press"], [{"reps": 5}]))
    created = client.post("/api/v1/routines", json=payload, headers=auth_headers).json()
    path = f"/api/v1/routines/{created['id']}"

    assert client.get("/api/v1/routines", headers=stranger).json() == []
    assert client.put(path, json=payload, headers=stranger).status_code == 404
    assert client.delete(path, headers=stranger).status_code == 404


def test_deleting_a_routine_keeps_the_training_done_from_it(
    client: TestClient, auth_headers: dict, exercise_ids: dict
) -> None:
    bench = exercise_ids["Barbell Bench Press"]
    created = client.post(
        "/api/v1/routines", json=routine("Push", (bench, [{"reps": 5}])), headers=auth_headers
    ).json()
    client.post(
        "/api/v1/workouts", json=workout(bench, routine_id=created["id"]), headers=auth_headers
    )
    listed = client.get("/api/v1/routines", headers=auth_headers).json()[0]
    assert listed["last_performed_on"] == "2026-12-01"

    client.delete(f"/api/v1/routines/{created['id']}", headers=auth_headers)

    assert len(client.get("/api/v1/workouts", headers=auth_headers).json()) == 1


# ---------------------------------------------------------------
# Live workouts
# ---------------------------------------------------------------
def test_a_live_workout_keeps_its_title_and_length(
    client: TestClient, auth_headers: dict, exercise_ids: dict
) -> None:
    body = client.post(
        "/api/v1/workouts",
        json=workout(
            exercise_ids["Barbell Bench Press"],
            title="Push",
            started_at="2026-12-01T18:00:00-08:00",
            ended_at="2026-12-01T19:02:00-08:00",
        ),
        headers=auth_headers,
    ).json()

    assert (body["title"], body["duration_minutes"]) == ("Push", 62)


def test_sending_the_same_workout_twice_saves_it_once(
    client: TestClient, auth_headers: dict, exercise_ids: dict
) -> None:
    """The reply got lost in a basement gym, so the phone tries again."""
    payload = workout(exercise_ids["Barbell Bench Press"], client_key=str(uuid4()))

    first = client.post("/api/v1/workouts", json=payload, headers=auth_headers).json()
    second = client.post("/api/v1/workouts", json=payload, headers=auth_headers).json()

    assert first["id"] == second["id"]
    assert len(client.get("/api/v1/workouts", headers=auth_headers).json()) == 1


def test_someone_elses_key_means_nothing_to_you(
    client: TestClient, auth_headers: dict, stranger: dict, exercise_ids: dict
) -> None:
    payload = workout(exercise_ids["Barbell Bench Press"], client_key=str(uuid4()))
    mine = client.post("/api/v1/workouts", json=payload, headers=auth_headers).json()
    theirs = client.post("/api/v1/workouts", json=payload, headers=stranger).json()

    assert mine["id"] != theirs["id"]


def test_a_routine_deleted_mid_workout_does_not_lose_the_workout(
    client: TestClient, auth_headers: dict, exercise_ids: dict
) -> None:
    response = client.post(
        "/api/v1/workouts",
        json=workout(exercise_ids["Barbell Bench Press"], routine_id=999_999),
        headers=auth_headers,
    )
    assert response.status_code == 201


@pytest.mark.parametrize(
    "broken",
    [
        # Ends before it starts.
        {"started_at": "2026-12-01T19:00:00Z", "ended_at": "2026-12-01T18:00:00Z"},
        # No time zone, so nobody can say when it was.
        {"started_at": "2026-12-01T19:00:00"},
    ],
)
def test_impossible_times_are_refused(
    client: TestClient, auth_headers: dict, exercise_ids: dict, broken: dict
) -> None:
    response = client.post(
        "/api/v1/workouts",
        json=workout(exercise_ids["Barbell Bench Press"], **broken),
        headers=auth_headers,
    )
    assert response.status_code == 422


def test_help_from_a_machine_is_not_counted_as_lifted(
    client: TestClient, auth_headers: dict, exercise_ids: dict
) -> None:
    payload = workout(exercise_ids["Pull-Up"])
    payload["exercises"][0]["sets"] = [{"weight_kg": 0, "assistance_kg": 20, "reps": 8}]

    body = client.post("/api/v1/workouts", json=payload, headers=auth_headers).json()

    assert body["exercises"][0]["sets"][0]["assistance_kg"] == 20
    assert body["total_volume_kg"] == 0


def test_last_time_is_the_most_recent_session(
    client: TestClient, auth_headers: dict, stranger: dict, exercise_ids: dict
) -> None:
    bench, press = exercise_ids["Barbell Bench Press"], exercise_ids["Overhead Press"]
    for day, weight in [("2026-12-08", 85), ("2026-12-01", 80)]:  # logged out of order
        payload = workout(bench, performed_on=day)
        payload["exercises"][0]["sets"][0]["weight_kg"] = weight
        client.post("/api/v1/workouts", json=payload, headers=auth_headers)

    path = f"/api/v1/exercises/last-time?ids={bench}&ids={press}"
    body = client.get(path, headers=auth_headers).json()

    # The press was never trained, so it is simply absent.
    assert [(b["exercise_id"], b["performed_on"], b["sets"][0]["load_kg"]) for b in body] == [
        (bench, "2026-12-08", 85)
    ]
    assert client.get(path, headers=stranger).json() == []


# ---------------------------------------------------------------
# Your own exercises
# ---------------------------------------------------------------
def test_an_added_exercise_counts_toward_its_muscles(
    client: TestClient, auth_headers: dict, stranger: dict
) -> None:
    response = client.post(
        "/api/v1/exercises",
        json={
            "name": "Hip Thrust",
            "equipment": "barbell",
            "main_muscle": "glutes",
            "other_muscles": ["hamstrings", "glutes"],
        },
        headers=auth_headers,
    )
    assert response.status_code == 201, response.text
    assert response.json()["category"] == "compound"

    with engine.connect() as conn:
        rows = conn.execute(
            text(
                "SELECT m.name, emg.contribution::float FROM exercise_muscle_groups emg "
                "JOIN muscle_groups m ON m.id = emg.muscle_group_id WHERE exercise_id = :id;"
            ),
            {"id": response.json()["id"]},
        ).all()
    assert dict(map(tuple, rows)) == {"glutes": 1.0, "hamstrings": 0.5}

    theirs = client.get("/api/v1/exercises", headers=stranger).json()
    assert "Hip Thrust" not in [e["name"] for e in theirs]


@pytest.mark.parametrize("name", ["Hip Thrust", "hip thrust", "Overhead Press"])
def test_a_taken_name_is_refused(client: TestClient, auth_headers: dict, name: str) -> None:
    exercise = {"name": "Hip Thrust", "equipment": "barbell", "main_muscle": "glutes"}
    client.post("/api/v1/exercises", json=exercise, headers=auth_headers)

    response = client.post(
        "/api/v1/exercises", json={**exercise, "name": name}, headers=auth_headers
    )
    assert response.status_code == 409


def test_an_unknown_muscle_leaves_nothing_behind(client: TestClient, auth_headers: dict) -> None:
    response = client.post(
        "/api/v1/exercises",
        json={"name": "Hip Thrust", "equipment": "barbell", "main_muscle": "nose"},
        headers=auth_headers,
    )
    assert response.status_code == 422
    names = [e["name"] for e in client.get("/api/v1/exercises", headers=auth_headers).json()]
    assert "Hip Thrust" not in names


# ---------------------------------------------------------------
# Staying signed in
# ---------------------------------------------------------------
def test_a_token_can_be_renewed_while_it_works(client: TestClient, auth_headers: dict) -> None:
    renewed = client.post("/api/v1/auth/refresh", headers=auth_headers)
    assert renewed.status_code == 200

    headers = {"Authorization": f"Bearer {renewed.json()['access_token']}"}
    assert client.get("/api/v1/auth/me", headers=headers).status_code == 200


def test_renewing_cannot_go_on_forever(client: TestClient, registered_user: dict) -> None:
    """Otherwise a stolen token could be kept alive for good."""
    long_ago = datetime.now(timezone.utc) - security.MAX_SESSION - timedelta(minutes=1)
    token = security.create_access_token(registered_user["id"], signed_in_at=long_ago)

    response = client.post("/api/v1/auth/refresh", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 401


def test_renewing_keeps_the_original_sign_in_time(registered_user: dict) -> None:
    earlier = datetime.now(timezone.utc) - timedelta(hours=5)
    token = security.create_access_token(registered_user["id"], signed_in_at=earlier)

    renewed = security.renew_access_token(token)

    claims = jwt.decode(renewed, JWT_SECRET_KEY, algorithms=[JWT_ALGORITHM])
    assert claims["auth_time"] == int(earlier.timestamp())


def test_an_expired_token_cannot_be_renewed(client: TestClient, registered_user: dict) -> None:
    past = datetime.now(timezone.utc) - timedelta(minutes=1)
    token = jwt.encode(
        {"sub": str(registered_user["id"]), "iat": past, "exp": past},
        JWT_SECRET_KEY,
        algorithm=JWT_ALGORITHM,
    )
    response = client.post("/api/v1/auth/refresh", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 401
