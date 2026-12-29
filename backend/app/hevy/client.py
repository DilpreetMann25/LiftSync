"""Hevy API client.

Response shapes come from real responses, not third-party docs:

  GET /v1/workouts?page=&pageSize=
      {"page", "page_count", "workouts": [{
          "id", "title", "description", "start_time", "end_time",
          "updated_at", "exercises": [{
              "index", "title", "exercise_template_id", "superset_id",
              "sets": [{"index", "type", "weight_kg", "reps",
                        "distance_meters", "duration_seconds", "rpe"}]}]}]}

  GET /v1/exercise_templates/{id}
      {"id", "title", "type", "primary_muscle_group",
       "secondary_muscle_groups", "equipment", "is_custom"}

Like app/llm.py, the sync code talks to the HevySource Protocol, not to
this class. Tests pass a fake that returns canned data, so the suite
never makes a network call or needs a real API key.
"""

from __future__ import annotations

import time
from collections.abc import Iterator
from typing import Any, Protocol

import httpx

from app.config import HEVY_API_BASE_URL


class HevyError(Exception):
    """Hevy failed or was unreachable."""


class HevyAuthError(HevyError):
    """Hevy rejected the API key."""


class HevyNotFound(HevyError):
    """The requested object doesn't exist (e.g. a deleted custom exercise)."""


class HevySource(Protocol):
    def check_key(self) -> int:
        """Validate the key; return the number of workouts."""
        ...

    def iter_workouts(self) -> Iterator[dict[str, Any]]:
        """Every workout, across all pages."""
        ...

    def get_exercise_template(self, template_id: str) -> dict[str, Any]: ...


class HevyClient:
    # Workouts are large objects; Hevy caps page size for them. 10 keeps
    # each response small and is the commonly documented maximum.
    PAGE_SIZE = 10

    def __init__(
        self,
        api_key: str,
        base_url: str = HEVY_API_BASE_URL,
        timeout: float = 15.0,
        max_retries: int = 3,
    ) -> None:
        self._http = httpx.Client(
            base_url=base_url,
            headers={"api-key": api_key, "accept": "application/json"},
            timeout=timeout,
        )
        self._max_retries = max_retries

    def close(self) -> None:
        self._http.close()

    def _get(self, path: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
        """GET with retries for the failures that are worth retrying.

        Retried: network errors, 429 (rate limited), 5xx (Hevy's fault).
        Not retried: 401/403 and 404 -- asking again won't change the
        answer, and hammering an auth endpoint with a bad key is rude.
        Backoff doubles each time (1s, 2s, 4s) so a struggling server
        gets breathing room instead of a stampede.
        """
        for attempt in range(self._max_retries + 1):
            try:
                response = self._http.get(path, params=params)
            except httpx.TransportError as exc:
                if attempt == self._max_retries:
                    raise HevyError(f"Couldn't reach Hevy: {exc}") from exc
                time.sleep(2**attempt)
                continue

            status = response.status_code
            if status in (401, 403):
                raise HevyAuthError("Hevy rejected the API key.")
            if status == 404:
                raise HevyNotFound(path)
            if status == 429 or status >= 500:
                if attempt == self._max_retries:
                    raise HevyError(f"Hevy returned {status} after {attempt + 1} attempts.")
                retry_after = response.headers.get("retry-after", "")
                delay = float(retry_after) if retry_after.isdigit() else 2**attempt
                time.sleep(min(delay, 30))
                continue
            if status != 200:
                raise HevyError(f"Hevy returned {status}: {response.text[:200]}")
            return response.json()

        raise HevyError("Retries exhausted.")  # unreachable, keeps type checkers happy

    def check_key(self) -> int:
        # pageSize=1 makes page_count equal the total number of workouts.
        data = self._get("/v1/workouts", {"page": 1, "pageSize": 1})
        return int(data.get("page_count") or 0)

    def iter_workouts(self) -> Iterator[dict[str, Any]]:
        page = 1
        while True:
            data = self._get("/v1/workouts", {"page": page, "pageSize": self.PAGE_SIZE})
            yield from data.get("workouts", [])
            if page >= int(data.get("page_count") or 0):
                return
            page += 1

    def get_exercise_template(self, template_id: str) -> dict[str, Any]:
        data = self._get(f"/v1/exercise_templates/{template_id}")
        # Tolerate either a bare object or one wrapped in a key.
        return data.get("exercise_template", data)
