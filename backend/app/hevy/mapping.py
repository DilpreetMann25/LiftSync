"""Translate Hevy's exercise vocabulary into LiftSync's.

Two vocabularies, and they don't line up:

  Hevy        "shoulders", "quadriceps", "upper_back", "abdominals", ...
  LiftSync    front_delts / side_delts / rear_delts, quads, mid_back, abs, ...

Most names map one-to-one. "shoulders" doesn't: LiftSync splits the
delts on purpose, because an overhead press and a rear-delt fly train
almost nothing in common. Hevy can't tell us which head, so the exercise
NAME is used to decide, and anything the name doesn't settle is flagged
for a human to review rather than silently guessed.
"""

from __future__ import annotations

import re
from decimal import Decimal
from typing import Any

PRIMARY = Decimal("1.00")
SECONDARY = Decimal("0.50")

# Hevy muscle group -> LiftSync muscle group. "shoulders" is handled
# separately; groups missing here have no LiftSync equivalent and mark
# the exercise for review.
HEVY_TO_LIFTSYNC_MUSCLE: dict[str, str] = {
    "chest": "chest",
    "lats": "lats",
    "upper_back": "mid_back",
    "traps": "mid_back",
    "lower_back": "lower_back",
    "biceps": "biceps",
    "triceps": "triceps",
    "forearms": "forearms",
    "quadriceps": "quads",
    "hamstrings": "hamstrings",
    "glutes": "glutes",
    "abductors": "glutes",
    "calves": "calves",
    "abdominals": "abs",
}

# Word-boundary patterns, checked IN ORDER -- the first match wins.
# Word boundaries matter: a plain substring check for "rear" would match
# "foREARm". Order matters too: "Rear Delt Lateral Raise" must hit the
# rear rule before "lateral" claims it, and "Upright Row" must hit the
# side rule before the general rows rule does.
_DELT_RULES: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"\b(rear|reverse fly|reverse flye|reverse pec|face pull)\b"), "rear_delts"),
    (re.compile(r"\b(lateral|side raise|upright row|y raise|y-raise)\b"), "side_delts"),
    (re.compile(r"\brow\b"), "rear_delts"),
    (re.compile(r"\b(press|front raise|arnold)\b"), "front_delts"),
]

# Hevy titles that correspond to LiftSync's built-in exercises, so they
# reuse the hand-tuned muscle contributions from migration 0002 instead
# of auto-generated ones. Best-effort: Hevy's exact titles aren't
# verified. A miss is harmless -- the exercise becomes a custom one.
GLOBAL_ALIASES: dict[str, str] = {
    "Bench Press (Barbell)": "Barbell Bench Press",
    "Squat (Barbell)": "Barbell Back Squat",
    "Overhead Press (Barbell)": "Overhead Press",
    "Deadlift (Barbell)": "Conventional Deadlift",
    "Bent Over Row (Barbell)": "Barbell Row",
    "Pull Up": "Pull-Up",
    "Incline Bench Press (Dumbbell)": "Incline Dumbbell Press",
    "Romanian Deadlift (Barbell)": "Romanian Deadlift",
    "Leg Press (Machine)": "Leg Press",
    "Lateral Raise (Dumbbell)": "Dumbbell Lateral Raise",
    "Face Pull": "Face Pull",
    "Bicep Curl (Barbell)": "Barbell Curl",
    "Triceps Pushdown": "Cable Tricep Pushdown",
    "Lying Leg Curl (Machine)": "Lying Leg Curl",
    "Standing Calf Raise (Machine)": "Standing Calf Raise",
}


def resolve_shoulders(title: str) -> tuple[str, bool]:
    """Which delt head a 'shoulders' exercise trains. Returns (muscle, confident)."""
    lowered = title.lower()
    for pattern, muscle in _DELT_RULES:
        if pattern.search(lowered):
            return muscle, True
    # Front delts are the most common answer, but it's a guess.
    return "front_delts", False


def contributions_for(template: dict[str, Any]) -> tuple[dict[str, Decimal], bool]:
    """Muscle contributions for a Hevy exercise, and whether to flag it.

    Primary muscle -> 1.00, each secondary -> 0.50. If two Hevy groups
    land on the same LiftSync muscle, the larger contribution wins.
    """
    title = template.get("title") or ""
    contributions: dict[str, Decimal] = {}
    needs_review = False

    def add(group: str, weight: Decimal) -> None:
        nonlocal needs_review
        if group == "shoulders":
            muscle, confident = resolve_shoulders(title)
            needs_review = needs_review or not confident
        else:
            muscle = HEVY_TO_LIFTSYNC_MUSCLE.get(group)
            if muscle is None:  # neck, adductors, full_body, cardio, other...
                needs_review = True
                return
        contributions[muscle] = max(contributions.get(muscle, Decimal(0)), weight)

    primary = template.get("primary_muscle_group")
    if primary:
        add(primary, PRIMARY)
    for group in template.get("secondary_muscle_groups") or []:
        add(group, SECONDARY)

    # An exercise mapped to no muscles is invisible to every volume
    # query -- the silent-zero problem the Phase 1 verification query
    # was written to catch. Never let one through unflagged.
    if not contributions:
        needs_review = True

    return contributions, needs_review


def weight_is_assistance(hevy_type: str) -> bool:
    """Whether Hevy's weight column holds HELP rather than load.

    True for assisted dips and pull-ups ('bodyweight_assisted_reps'),
    where a bigger number means an easier set.
    """
    return "assisted" in hevy_type


def category_for(template: dict[str, Any]) -> str:
    """compound or isolation.

    A heuristic: two or more secondary muscles means the movement spans
    several joints. It matters because plateau detection gives isolation
    lifts a longer window, and a wrong label is fixable in review.
    """
    return "compound" if len(template.get("secondary_muscle_groups") or []) >= 2 else "isolation"
