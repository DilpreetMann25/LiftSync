"""Tests for the Hevy integration.

No network calls: FakeHevy stands in for the real API, built from the
same response shapes Hevy actually returned (see app/hevy/client.py).
The fake can also misbehave on demand -- reject a key, fail halfway
through a listing -- which is how the failure guarantees get tested.
A real API can't be made to fail on cue.
"""

from copy import deepcopy
from datetime import date, timedelta
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.crypto import decrypt_secret
from app.db import engine
from app.hevy.client import HevyAuthError, HevyError, HevyNotFound
from app.main import app
from app.routers.integrations import hevy_client_factory

URL = "/api/v1/integrations/hevy"
API_KEY = "hevy-test-key-123"


# ---------------------------------------------------------------
# Builders for Hevy-shaped data
# ---------------------------------------------------------------


def hevy_set(weight_kg, reps, kind="normal", rpe=None):
    return {
        "type": kind,
        "weight_kg": weight_kg,
        "reps": reps,
        "distance_meters": None,
        "duration_seconds": None,
        "rpe": rpe,
        "custom_metric": None,
    }


def cardio_set(seconds=300):
    return {
        "type": "normal",
        "weight_kg": None,
        "reps": None,
        "distance_meters": 0,
        "duration_seconds": seconds,
        "rpe": None,
        "custom_metric": None,
    }


def hevy_exercise(template_id, title, sets, superset_id=None):
    return {
        "title": title,
        "notes": None,
        "exercise_template_id": template_id,
        "superset_id": superset_id,
        "sets": [{**s, "index": i} for i, s in enumerate(sets)],
    }


def hevy_workout(workout_id, start, end, exercises, updated="2026-09-23T20:30:05.317Z", title="Full body"):
    return {
        "id": workout_id,
        "title": title,
        "routine_id": None,
        "description": "",
        "start_time": start,
        "end_time": end,
        "updated_at": updated,
        "created_at": updated,
        "exercises": [{**e, "index": i} for i, e in enumerate(exercises)],
    }


TEMPLATES = {
    "CHEST01": {
        "id": "CHEST01", "title": "Chest Press (Machine)", "type": "weight_reps",
        "primary_muscle_group": "chest", "secondary_muscle_groups": ["shoulders", "triceps"],
        "equipment": "machine", "is_custom": False,
    },
    "LATRAISE": {
        "id": "LATRAISE", "title": "Lateral Raise (Cable)", "type": "weight_reps",
        "primary_muscle_group": "shoulders", "secondary_muscle_groups": [],
        "equipment": "cable", "is_custom": False,
    },
    "BENCH01": {
        "id": "BENCH01", "title": "Bench Press (Barbell)", "type": "weight_reps",
        "primary_muscle_group": "chest", "secondary_muscle_groups": ["shoulders", "triceps"],
        "equipment": "barbell", "is_custom": False,
    },
    "NECK01": {
        "id": "NECK01", "title": "Neck Curl", "type": "reps_only",
        "primary_muscle_group": "neck", "secondary_muscle_groups": [],
        "equipment": "none", "is_custom": False,
    },
    "DIPS01": {
        "id": "DIPS01", "title": "Chest Dip (Assisted)", "type": "bodyweight_assisted_reps",
        "primary_muscle_group": "chest", "secondary_muscle_groups": ["shoulders", "triceps"],
        "equipment": "machine", "is_custom": False,
    },
    "CYCLE01": {
        "id": "CYCLE01", "title": "Cycling", "type": "duration",
        "primary_muscle_group": "cardio", "secondary_muscle_groups": [],
        "equipment": "machine", "is_custom": False,
    },
}


def default_workouts():
    return [
        # Mirrors the real response: cardio first, warmups, lb-converted kg.
        hevy_workout("w-1", "2026-09-23T18:48:27+00:00", "2026-09-23T20:30:00+00:00", [
            hevy_exercise("CYCLE01", "Cycling", [cardio_set()]),
            hevy_exercise("CHEST01", "Chest Press (Machine)", [
                hevy_set(20.41168092460379, 10, "warmup"),   # 45 lb
                hevy_set(40.82336184920758, 4),              # 90 lb
                hevy_set(40.82336184920758, 4),
            ]),
            hevy_exercise("LATRAISE", "Lateral Raise (Cable)", [
                hevy_set(5.669911367945497, 10),
                hevy_set(5.669911367945497, 10),
            ]),
        ]),
        hevy_workout("w-2", "2026-09-25T17:00:00+00:00", "2026-09-25T18:00:00+00:00", [
            hevy_exercise("BENCH01", "Bench Press (Barbell)", [
                hevy_set(61.235042773811365, 5),             # 135 lb
                hevy_set(61.235042773811365, 5),
            ]),
            hevy_exercise("NECK01", "Neck Curl", [hevy_set(None, 15)]),  # bodyweight
        ], updated="2026-09-25T18:00:05.000Z", title="Push"),
    ]


class FakeHevy:
    def __init__(self):
        self.workouts = default_workouts()
        self.templates = deepcopy(TEMPLATES)
        self.reject_key = False
        self.fail_after = None          # raise mid-listing after N workouts
        self.template_calls: list[str] = []

    def check_key(self):
        if self.reject_key:
            raise HevyAuthError("Hevy rejected the API key.")
        return len(self.workouts)

    def iter_workouts(self):
        for i, workout in enumerate(deepcopy(self.workouts)):
            if self.fail_after is not None and i >= self.fail_after:
                raise HevyError("Simulated Hevy outage")
            yield workout

    def get_exercise_template(self, template_id):
        self.template_calls.append(template_id)
        if template_id not in self.templates:
            raise HevyNotFound(template_id)
        return deepcopy(self.templates[template_id])


# ---------------------------------------------------------------
# Fixtures and helpers
# ---------------------------------------------------------------


@pytest.fixture
def hevy():
    fake = FakeHevy()
    # The dependency returns a factory; the override returns a factory
    # that always hands back this one fake.
    app.dependency_overrides[hevy_client_factory] = lambda: (lambda api_key: fake)
    yield fake
    app.dependency_overrides.pop(hevy_client_factory, None)


@pytest.fixture
def connected(client: TestClient, auth_headers: dict, hevy: FakeHevy) -> FakeHevy:
    response = client.put(URL, json={"api_key": API_KEY}, headers=auth_headers)
    assert response.status_code == 200, response.text
    return hevy


def sync(client: TestClient, headers: dict):
    return client.post(f"{URL}/sync", headers=headers)


def scalar(sql: str, **params):
    with engine.connect() as conn:
        return conn.execute(text(sql), params).scalar_one()


def count(table: str, where: str = "TRUE") -> int:
    return scalar(f"SELECT COUNT(*) FROM {table} WHERE {where};")


def contribution(exercise_name: str, muscle: str):
    with engine.connect() as conn:
        return conn.execute(
            text(
                """
                SELECT emg.contribution
                FROM exercises e
                JOIN exercise_muscle_groups emg ON emg.exercise_id = e.id
                JOIN muscle_groups m ON m.id = emg.muscle_group_id
                WHERE e.name = :name AND m.name = :muscle;
                """
            ),
            {"name": exercise_name, "muscle": muscle},
        ).scalar_one_or_none()


# ---------------------------------------------------------------
# Connecting
# ---------------------------------------------------------------


def test_connect_requires_authentication(client: TestClient, hevy: FakeHevy) -> None:
    assert client.put(URL, json={"api_key": API_KEY}).status_code == 401


def test_key_is_stored_encrypted_and_never_returned(
    client: TestClient, auth_headers: dict, hevy: FakeHevy
) -> None:
    response = client.put(URL, json={"api_key": API_KEY}, headers=auth_headers)

    assert response.status_code == 200
    assert response.json()["connected"] is True
    assert response.json()["workouts_in_hevy"] == 2
    assert API_KEY not in response.text

    stored = scalar("SELECT api_key_encrypted FROM user_integrations;")
    assert stored != API_KEY
    assert API_KEY not in stored
    assert decrypt_secret(stored) == API_KEY


def test_a_rejected_key_is_not_saved(client: TestClient, auth_headers: dict, hevy: FakeHevy) -> None:
    hevy.reject_key = True

    response = client.put(URL, json={"api_key": API_KEY}, headers=auth_headers)

    assert response.status_code == 400
    assert count("user_integrations") == 0


def test_sync_without_connecting_is_404(client: TestClient, auth_headers: dict, hevy: FakeHevy) -> None:
    assert sync(client, auth_headers).status_code == 404


# ---------------------------------------------------------------
# Importing
# ---------------------------------------------------------------


def test_first_sync_imports_strength_sets_and_skips_cardio(
    client: TestClient, auth_headers: dict, connected: FakeHevy
) -> None:
    response = sync(client, auth_headers)

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["workouts_created"] == 2
    assert body["sets_skipped"] == 1                 # the cycling set
    assert count("workouts", "source = 'hevy'") == 2
    assert count("sets") == 3 + 2 + 2 + 1            # chest, lateral, bench, neck


def test_weights_are_rounded_to_two_decimals(
    client: TestClient, auth_headers: dict, connected: FakeHevy
) -> None:
    sync(client, auth_headers)

    assert count("sets", "weight_kg = 20.41") == 1   # 45 lb warmup
    assert count("sets", "weight_kg = 40.82") == 2   # 90 lb
    assert count("sets", "weight_kg = 61.24") == 2   # 135 lb


def test_warmups_are_flagged(client: TestClient, auth_headers: dict, connected: FakeHevy) -> None:
    sync(client, auth_headers)

    assert count("sets", "is_warmup") == 1


def test_bodyweight_sets_import_at_zero_load(
    client: TestClient, auth_headers: dict, connected: FakeHevy
) -> None:
    sync(client, auth_headers)

    assert count("sets", "weight_kg = 0 AND reps = 15") == 1


def test_dates_use_the_lifters_time_zone(
    client: TestClient, auth_headers: dict, connected: FakeHevy
) -> None:
    """04:30 UTC on the 24th is 21:30 on the 23rd in Vancouver."""
    connected.workouts = [
        hevy_workout("late", "2026-09-24T04:30:00+00:00", "2026-09-24T05:30:00+00:00", [
            hevy_exercise("CHEST01", "Chest Press (Machine)", [hevy_set(40.0, 5)]),
        ])
    ]
    client.patch("/api/v1/auth/me", json={"timezone": "America/Vancouver"}, headers=auth_headers)

    sync(client, auth_headers)

    assert str(scalar("SELECT performed_on FROM workouts;")) == "2026-09-23"


def assisted_dip_workout(workout_id, days_ago, help_kg):
    day = (date.today() - timedelta(days=days_ago)).isoformat()
    return hevy_workout(workout_id, f"{day}T18:00:00+00:00", f"{day}T19:00:00+00:00", [
        hevy_exercise("DIPS01", "Chest Dip (Assisted)", [hevy_set(help_kg, 8)]),
    ], updated=f"{day}T19:00:00Z")


def test_assistance_is_not_counted_as_weight_lifted(
    client: TestClient, auth_headers: dict, connected: FakeHevy
) -> None:
    """40 kg on an assisted dip is help, not load."""
    connected.workouts = [assisted_dip_workout("dips", 3, 40.0)]

    sync(client, auth_headers)

    assert count("sets", "assistance_kg = 40 AND weight_kg = 0 AND volume_kg = 0") == 1
    summary = client.get("/api/v1/workouts", headers=auth_headers).json()[0]
    assert summary["total_volume_kg"] == 0


def test_needing_less_help_is_not_a_plateau(
    client: TestClient, auth_headers: dict, connected: FakeHevy
) -> None:
    """Six sessions, 45 kg of help down to 20. That is steady progress.

    Read as weight lifted, it looked like a lifter getting weaker.
    """
    schedule = zip((35, 30, 25, 18, 12, 6), (45.0, 40.0, 35.0, 30.0, 25.0, 20.0))
    connected.workouts = [assisted_dip_workout(f"d{d}", d, kg) for d, kg in schedule]

    sync(client, auth_headers)

    assert client.get("/api/v1/analytics/plateaus", headers=auth_headers).json() == []

    dips = scalar("SELECT id FROM exercises WHERE name = 'Chest Dip (Assisted)';")
    points = client.get(
        f"/api/v1/analytics/exercises/{dips}/progression?weeks=8", headers=auth_headers
    ).json()
    assert [p["assistance"] for p in points] == [45, 40, 35, 30, 25, 20]


def test_workouts_imported_before_0005_are_corrected(
    client: TestClient, auth_headers: dict, connected: FakeHevy
) -> None:
    """Recreate what 0004 stored, apply 0005's reset, and sync again."""
    connected.workouts = [assisted_dip_workout("dips", 3, 40.0)]
    sync(client, auth_headers)
    with engine.connect() as conn:
        conn.execute(text("UPDATE sets SET weight_kg = 40, assistance_kg = 0;"))
        conn.execute(text("UPDATE exercise_links SET external_type = NULL;"))
        conn.execute(text("UPDATE workouts SET external_updated_at = NULL;"))
        conn.commit()

    body = sync(client, auth_headers).json()

    assert body["workouts_updated"] == 1
    assert body["exercises_created"] == 0
    assert count("sets", "assistance_kg = 40 AND weight_kg = 0") == 1
    assert sync(client, auth_headers).json()["workouts_unchanged"] == 1


def test_cardio_only_workout_is_skipped(
    client: TestClient, auth_headers: dict, connected: FakeHevy
) -> None:
    connected.workouts = [
        hevy_workout("ride", "2026-09-20T15:00:00+00:00", "2026-09-20T16:00:00+00:00", [
            hevy_exercise("CYCLE01", "Cycling", [cardio_set(3600)]),
        ])
    ]

    body = sync(client, auth_headers).json()

    assert body["workouts_skipped"] == 1
    assert body["workouts_created"] == 0
    assert count("workouts") == 0


# ---------------------------------------------------------------
# Re-syncing: idempotence, edits, deletions
# ---------------------------------------------------------------


def test_syncing_twice_changes_nothing(client: TestClient, auth_headers: dict, connected: FakeHevy) -> None:
    sync(client, auth_headers)
    second = sync(client, auth_headers).json()

    assert second["workouts_created"] == 0
    assert second["workouts_unchanged"] == 2
    assert count("workouts") == 2
    assert count("sets") == 8


def test_a_workout_edited_in_hevy_is_replaced(
    client: TestClient, auth_headers: dict, connected: FakeHevy
) -> None:
    sync(client, auth_headers)

    edited = connected.workouts[1]
    edited["updated_at"] = "2026-09-26T10:00:00.000Z"
    edited["exercises"][0]["sets"].append({**hevy_set(65.0, 3), "index": 2})

    body = sync(client, auth_headers).json()

    assert body["workouts_updated"] == 1
    assert body["workouts_unchanged"] == 1
    assert count("workouts") == 2
    assert count("sets") == 9


def test_a_workout_deleted_in_hevy_is_removed(
    client: TestClient, auth_headers: dict, connected: FakeHevy
) -> None:
    sync(client, auth_headers)
    connected.workouts.pop(0)

    body = sync(client, auth_headers).json()

    assert body["workouts_deleted"] == 1
    assert count("workouts") == 1


def test_manual_workouts_are_never_touched(
    client: TestClient, auth_headers: dict, connected: FakeHevy, exercise_ids: dict
) -> None:
    client.post(
        "/api/v1/workouts",
        json={
            "performed_on": "2026-09-20",
            "exercises": [{"exercise_id": exercise_ids["Overhead Press"], "sets": [{"weight_kg": 60, "reps": 5}]}],
        },
        headers=auth_headers,
    )
    sync(client, auth_headers)
    connected.workouts = []           # everything "deleted" in Hevy

    sync(client, auth_headers)

    assert count("workouts", "source = 'manual'") == 1
    assert count("workouts", "source = 'hevy'") == 0


# ---------------------------------------------------------------
# Failure: all or nothing
# ---------------------------------------------------------------


def test_a_failed_first_sync_saves_nothing(
    client: TestClient, auth_headers: dict, connected: FakeHevy
) -> None:
    connected.fail_after = 1          # first workout arrives, then Hevy dies

    response = sync(client, auth_headers)

    assert response.status_code == 502
    assert count("workouts") == 0
    assert count("exercises", "created_by_user_id IS NOT NULL") == 0
    assert scalar("SELECT status FROM import_runs ORDER BY id DESC LIMIT 1;") == "failed"


def test_a_failed_resync_deletes_nothing(
    client: TestClient, auth_headers: dict, connected: FakeHevy
) -> None:
    """THE important one. A half-fetched list must never be read as
    "everything after page N was deleted"."""
    sync(client, auth_headers)
    connected.fail_after = 1

    response = sync(client, auth_headers)

    assert response.status_code == 502
    assert count("workouts") == 2
    assert count("sets") == 8


# ---------------------------------------------------------------
# Exercise mapping
# ---------------------------------------------------------------


def test_lateral_raise_maps_to_side_delts(
    client: TestClient, auth_headers: dict, connected: FakeHevy
) -> None:
    """Hevy only knows "shoulders"; the exercise name decides the head."""
    sync(client, auth_headers)

    assert contribution("Lateral Raise (Cable)", "side_delts") == Decimal("1.00")
    assert contribution("Lateral Raise (Cable)", "front_delts") is None


def test_secondary_muscles_get_half_credit(
    client: TestClient, auth_headers: dict, connected: FakeHevy
) -> None:
    sync(client, auth_headers)

    assert contribution("Chest Press (Machine)", "chest") == Decimal("1.00")
    assert contribution("Chest Press (Machine)", "front_delts") == Decimal("0.50")
    assert contribution("Chest Press (Machine)", "triceps") == Decimal("0.50")
    assert scalar("SELECT category::text FROM exercises WHERE name = 'Chest Press (Machine)';") == "compound"


def test_known_lifts_reuse_the_builtin_exercise(
    client: TestClient, auth_headers: dict, connected: FakeHevy, exercise_ids: dict
) -> None:
    sync(client, auth_headers)

    linked = scalar("SELECT exercise_id FROM exercise_links WHERE external_id = 'BENCH01';")
    assert linked == exercise_ids["Barbell Bench Press"]


def test_unmappable_exercises_are_flagged_for_review(
    client: TestClient, auth_headers: dict, connected: FakeHevy
) -> None:
    sync(client, auth_headers)

    review = client.get(f"{URL}/review", headers=auth_headers).json()
    assert [item["hevy_title"] for item in review] == ["Neck Curl"]
    assert client.get(URL, headers=auth_headers).json()["exercises_needing_review"] == 1


def test_each_exercise_is_fetched_from_hevy_once(
    client: TestClient, auth_headers: dict, connected: FakeHevy
) -> None:
    sync(client, auth_headers)
    connected.workouts[0]["updated_at"] = "2026-09-30T00:00:00.000Z"   # force re-processing

    sync(client, auth_headers)

    # Cycling is never fetched: it had no importable sets.
    assert sorted(connected.template_calls) == ["BENCH01", "CHEST01", "LATRAISE", "NECK01"]


def test_imported_exercises_appear_only_for_their_owner(
    client: TestClient, auth_headers: dict, connected: FakeHevy
) -> None:
    sync(client, auth_headers)

    mine = {e["name"] for e in client.get("/api/v1/exercises", headers=auth_headers).json()}
    anonymous = {e["name"] for e in client.get("/api/v1/exercises").json()}

    assert "Chest Press (Machine)" in mine
    assert "Chest Press (Machine)" not in anonymous


# ---------------------------------------------------------------
# Disconnecting and settings
# ---------------------------------------------------------------


def test_disconnect_can_remove_imported_data(
    client: TestClient, auth_headers: dict, connected: FakeHevy
) -> None:
    sync(client, auth_headers)

    response = client.delete(f"{URL}?delete_imported=true", headers=auth_headers)

    assert response.status_code == 204
    assert count("user_integrations") == 0
    assert count("workouts") == 0


def test_unknown_time_zones_are_rejected(client: TestClient, auth_headers: dict) -> None:
    response = client.patch("/api/v1/auth/me", json={"timezone": "Mars/Olympus_Mons"}, headers=auth_headers)

    assert response.status_code == 422


def test_units_can_be_switched_to_imperial(client: TestClient, auth_headers: dict) -> None:
    response = client.patch("/api/v1/auth/me", json={"units": "imperial"}, headers=auth_headers)

    assert response.status_code == 200
    assert response.json()["units"] == "imperial"
