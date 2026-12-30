"""Tests for food logging, daily targets, and bodyweight."""

import pytest
from fastapi.testclient import TestClient

DAY = "2026-12-01"


@pytest.fixture
def foods(client: TestClient, auth_headers: dict) -> dict[str, int]:
    response = client.get("/api/v1/foods", headers=auth_headers)
    assert response.status_code == 200, response.text
    return {row["name"]: row["id"] for row in response.json()}


def log_food(client: TestClient, headers: dict, food_id: int, grams: float, **extra) -> dict:
    response = client.post(
        "/api/v1/nutrition/entries",
        json={"logged_on": DAY, "food_item_id": food_id, "quantity_g": grams, **extra},
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()


def other_user(client: TestClient) -> dict[str, str]:
    credentials = {"email": "other@example.com", "password": "other-password-123"}
    client.post("/api/v1/auth/register", json={**credentials, "display_name": "Other"})
    token = client.post(
        "/api/v1/auth/login",
        data={"username": credentials["email"], "password": credentials["password"]},
    ).json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def test_an_unlogged_day_is_empty_not_zero(client: TestClient, auth_headers: dict) -> None:
    """None and 0 are different claims: "not logged" versus "ate nothing"."""
    body = client.get(f"/api/v1/nutrition/days/{DAY}", headers=auth_headers).json()

    assert body["calories"] is None
    assert body["entries"] == []
    assert body["last_logged_on"] is None


def test_totals_are_the_sum_of_the_foods(
    client: TestClient, auth_headers: dict, foods: dict
) -> None:
    log_food(client, auth_headers, foods["Chicken Breast (raw)"], 200, meal="lunch")
    day = log_food(client, auth_headers, foods["White Rice (cooked)"], 300, meal="lunch")

    # 200g chicken = 240 kcal, 46g protein. 300g rice = 390 kcal, 8.1g.
    assert day["calories"] == 630
    assert day["protein_g"] == pytest.approx(54.1)
    assert sum(e["calories"] for e in day["entries"]) == day["calories"]


def test_removing_a_food_takes_it_off_the_total(
    client: TestClient, auth_headers: dict, foods: dict
) -> None:
    log_food(client, auth_headers, foods["Chicken Breast (raw)"], 200)
    day = log_food(client, auth_headers, foods["Banana"], 100)
    banana = next(e for e in day["entries"] if e["food_name"] == "Banana")

    after = client.delete(
        f"/api/v1/nutrition/entries/{banana['id']}", headers=auth_headers
    ).json()

    assert after["calories"] == 240


def test_removing_the_last_food_makes_the_day_unlogged_again(
    client: TestClient, auth_headers: dict, foods: dict
) -> None:
    """A leftover zero row would drag down the coach's 28-day average."""
    day = log_food(client, auth_headers, foods["Banana"], 100)

    after = client.delete(
        f"/api/v1/nutrition/entries/{day['entries'][0]['id']}", headers=auth_headers
    ).json()

    assert after["calories"] is None


def test_you_cannot_remove_someone_elses_food(
    client: TestClient, auth_headers: dict, foods: dict
) -> None:
    day = log_food(client, auth_headers, foods["Banana"], 100)

    response = client.delete(
        f"/api/v1/nutrition/entries/{day['entries'][0]['id']}", headers=other_user(client)
    )

    assert response.status_code == 404
    still = client.get(f"/api/v1/nutrition/days/{DAY}", headers=auth_headers).json()
    assert len(still["entries"]) == 1


def test_custom_foods_are_private(client: TestClient, auth_headers: dict) -> None:
    roti = client.post(
        "/api/v1/foods",
        json={"name": " Roti ", "calories_per_100g": 297, "protein_per_100g": 9.8},
        headers=auth_headers,
    )
    assert roti.status_code == 201
    assert roti.json()["name"] == "Roti"

    stranger = other_user(client)
    names = [f["name"] for f in client.get("/api/v1/foods", headers=stranger).json()]
    assert "Roti" not in names

    # Hidden from the list is not enough; guessing the id must fail too.
    response = client.post(
        "/api/v1/nutrition/entries",
        json={"logged_on": DAY, "food_item_id": roti.json()["id"], "quantity_g": 80},
        headers=stranger,
    )
    assert response.status_code == 400


def test_the_same_custom_food_cannot_be_added_twice(
    client: TestClient, auth_headers: dict
) -> None:
    food = {"name": "Roti", "calories_per_100g": 297}
    client.post("/api/v1/foods", json=food, headers=auth_headers)

    response = client.post(
        "/api/v1/foods", json={**food, "name": "roti"}, headers=auth_headers
    )

    assert response.status_code == 409


def test_targets_can_be_set_and_cleared(client: TestClient, auth_headers: dict) -> None:
    client.put(
        "/api/v1/nutrition/targets",
        json={"calories": 2600, "protein_g": 170},
        headers=auth_headers,
    )
    day = client.get(f"/api/v1/nutrition/days/{DAY}", headers=auth_headers).json()
    assert day["targets"] == {
        "calories": 2600, "protein_g": 170, "carbs_g": None, "fat_g": None,
    }

    cleared = client.put(
        "/api/v1/nutrition/targets", json={"protein_g": 170}, headers=auth_headers
    )
    assert cleared.json()["calories"] is None


def test_bodyweight_second_weigh_in_replaces_the_first(
    client: TestClient, auth_headers: dict
) -> None:
    for weight in (80.0, 79.4):
        client.put(
            "/api/v1/bodyweight",
            json={"measured_on": DAY, "weight_kg": weight},
            headers=auth_headers,
        )

    body = client.get(f"/api/v1/bodyweight?until={DAY}", headers=auth_headers).json()

    assert body == [{"measured_on": DAY, "weight_kg": 79.4}]


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("GET", "/api/v1/foods"),
        ("GET", f"/api/v1/nutrition/days/{DAY}"),
        ("PUT", "/api/v1/nutrition/targets"),
        ("GET", f"/api/v1/bodyweight?until={DAY}"),
    ],
)
def test_everything_here_needs_a_login(client: TestClient, method: str, path: str) -> None:
    assert client.request(method, path).status_code == 401
