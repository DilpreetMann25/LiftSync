"""Pydantic schemas — the shape of data crossing the API boundary.

WHAT THESE ARE FOR
------------------
A Pydantic model is a class that declares what data must look like.
Pydantic then enforces it: converting types where it safely can,
raising errors where it cannot.

You already have this idea in the database -- CHECK constraints,
NOT NULL, foreign keys. Schemas are the same instinct applied at the
other edge of the app:

    outside world  ──▶  [ Pydantic ]  ──▶  your code
                                      ──▶  [ Pydantic ]  ──▶ outside world

Nothing untyped gets in, nothing unshaped gets out.

NAMING
------
`...Out` = something the API returns.
`...In`  = something the API accepts (starting in the write endpoints).

Keeping them separate matters more than it looks. UserIn will accept a
plaintext password; UserOut must never contain a password hash. One
shared model would make leaking it a one-line mistake.
"""

from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import (
    AwareDatetime,
    BaseModel,
    EmailStr,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

# NutritionDay has a field called `date`. Inside that class the name then
# means the field, not the type, so the type needs a second name there.
DateType = date

# A short name someone typed: spaces trimmed, and not empty once they are.
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


# ---------------------------------------------------------------
# Auth
# ---------------------------------------------------------------
class UserIn(BaseModel):
    """Registration payload — what a new user SENDS."""

    # EmailStr rejects anything that is not a valid address before
    # your code runs. One annotation replaces a regex you would
    # otherwise write badly.
    email: EmailStr
    password: str = Field(..., min_length=8, max_length=72)
    display_name: str = Field(..., min_length=1, max_length=100)
    height_cm: float | None = Field(None, gt=0, lt=300)


class UserOut(BaseModel):
    """User data the API RETURNS.

    Note what is absent: password, password_hash. This is why In and
    Out are separate classes. Sharing one model between them is how
    password hashes end up in JSON responses -- and because Pydantic
    drops undeclared fields, leaking one here is not an oversight you
    can make by accident.
    """

    id: int
    email: EmailStr
    display_name: str
    height_cm: float | None = None
    timezone: str = "UTC"
    units: Literal["metric", "imperial"] = "metric"


class UserUpdate(BaseModel):
    """Profile settings a user can change. Omitted fields are left alone."""

    # An IANA zone name like "America/Vancouver"; checked against the
    # real time zone database by the endpoint, not just by length.
    timezone: str | None = Field(None, min_length=1, max_length=64)
    units: Literal["metric", "imperial"] | None = None


class Token(BaseModel):
    """What the login endpoint returns."""

    access_token: str
    # "bearer" is the standard scheme: the client sends
    # `Authorization: Bearer <token>` on subsequent requests.
    token_type: str = "bearer"


class ExerciseOut(BaseModel):
    """A movement from the exercise dictionary."""

    id: int
    name: str
    category: str
    equipment: str | None = None   # nullable in the database, optional here
    is_custom: bool = False        # created by this user (or their Hevy sync)
    is_assisted: bool = False      # the machine's number is help, not load


class ExerciseIn(BaseModel):
    """An exercise someone adds themselves."""

    name: Name
    equipment: Literal["barbell", "dumbbell", "machine", "cable", "bodyweight", "other"]
    # Names from the muscle_groups table. Without a muscle the exercise
    # would be missing from every volume chart, so one is required.
    main_muscle: str
    other_muscles: list[str] = Field(default_factory=list, max_length=6)


# ---------------------------------------------------------------
# Hevy integration
# ---------------------------------------------------------------
class HevyConnect(BaseModel):
    """The only time an API key crosses the API -- inbound, never out."""

    api_key: str = Field(..., min_length=8, max_length=200)


class SyncRunOut(BaseModel):
    run_id: int
    status: Literal["running", "succeeded", "failed"]
    started_at: datetime | None = None
    finished_at: datetime | None = None
    workouts_created: int = 0
    workouts_updated: int = 0
    workouts_unchanged: int = 0
    workouts_deleted: int = 0
    workouts_skipped: int = 0
    sets_skipped: int = 0
    exercises_created: int = 0
    error: str | None = None


class HevyStatus(BaseModel):
    """Connection state. Deliberately has no field that could hold the key."""

    connected: bool
    connected_at: datetime | None = None
    last_synced_at: datetime | None = None
    workouts_in_hevy: int | None = None
    exercises_needing_review: int = 0
    last_run: SyncRunOut | None = None


class ReviewMuscle(BaseModel):
    muscle_group: str
    contribution: float


class ReviewItem(BaseModel):
    """An imported exercise whose automatic muscle mapping was a guess."""

    exercise_id: int
    exercise_name: str
    hevy_title: str
    category: str
    muscles: list[ReviewMuscle]


# ---------------------------------------------------------------
# Workout logging — nested models
# ---------------------------------------------------------------
# A workout contains exercises, which contain sets. Pydantic models
# nest the same way, so ONE declaration validates the whole tree:
# reject a workout with 200 reps on set 3 of exercise 2, and the
# error tells you exactly that.
#
# Every bound here (ge, le, gt) duplicates a CHECK constraint in the
# database. Deliberate. The database guarantees nothing bad is ever
# STORED; these bounds mean the user gets a clear 422 explaining what
# was wrong, instead of an opaque 500 from a constraint violation.
# Two layers, two different jobs.


class SetIn(BaseModel):
    """One set as submitted by the client."""

    weight_kg: float = Field(..., ge=0, le=1000)
    # Help from the machine, on assisted lifts only.
    assistance_kg: float = Field(0, ge=0, le=1000)
    reps: int = Field(..., gt=0, le=100)
    rpe: float | None = Field(None, ge=1, le=10)
    is_warmup: bool = False

    @model_validator(mode="after")
    def helped_or_loaded(self) -> "SetIn":
        if self.weight_kg and self.assistance_kg:
            raise ValueError("a set is either helped or loaded, not both")
        return self


class WorkoutExerciseIn(BaseModel):
    """One exercise within a workout, plus its sets.

    No set_number field: the client sends sets in order and the server
    numbers them. Letting clients choose would invite duplicates and
    gaps, and the ordering is not theirs to decide.
    """

    exercise_id: int
    superset_group: int | None = Field(
        None, ge=0, description="Exercises sharing a value were performed alternating"
    )
    notes: str | None = None
    sets: list[SetIn] = Field(..., min_length=1)


class WorkoutIn(BaseModel):
    """A complete training session as submitted by the client."""

    performed_on: date
    title: str | None = Field(None, max_length=100)
    notes: str | None = None
    # AwareDatetime refuses a time without a zone. "18:30" on its own means
    # a different moment on a phone in Vancouver than on a server on UTC.
    started_at: AwareDatetime | None = None
    ended_at: AwareDatetime | None = None
    routine_id: int | None = None
    # Made up by the phone, once per workout. See migration 0007.
    client_key: UUID | None = None
    # min_length=1: a workout with no exercises is not a workout.
    exercises: list[WorkoutExerciseIn] = Field(..., min_length=1)

    @model_validator(mode="after")
    def ends_after_it_starts(self) -> "WorkoutIn":
        if self.started_at and self.ended_at and self.ended_at < self.started_at:
            raise ValueError("the workout ends before it starts")
        return self


class SetOut(BaseModel):
    id: int
    set_number: int
    weight_kg: float
    # Help from the machine on assisted lifts. Always 0 when weight_kg isn't.
    assistance_kg: float = 0
    reps: int
    rpe: float | None = None
    is_warmup: bool
    # Computed by Postgres, never sent by the client.
    volume_kg: float


class WorkoutExerciseOut(BaseModel):
    id: int
    exercise_id: int
    exercise_name: str
    order_index: int
    superset_group: int | None = None
    notes: str | None = None
    # True when this session beat every earlier one on estimated 1RM.
    is_best: bool = False
    sets: list[SetOut]


class WorkoutOut(BaseModel):
    """A full session with everything in it."""

    id: int
    performed_on: date
    title: str | None = None
    source: Literal["manual", "hevy"] = "manual"
    duration_minutes: int | None = None
    notes: str | None = None
    total_volume_kg: float = Field(..., description="Working sets only, warmups excluded")
    exercises: list[WorkoutExerciseOut]


class WorkoutSummary(BaseModel):
    """A session without its sets — for list views.

    Returning full nested detail for every workout in a list would be
    slow and mostly wasted. Separate read models for list and detail
    is standard API design.
    """

    id: int
    performed_on: date
    title: str | None = None
    source: Literal["manual", "hevy"] = "manual"
    exercise_count: int
    set_count: int
    total_volume_kg: float


# ---------------------------------------------------------------
# Routines
# ---------------------------------------------------------------
class RoutineSet(BaseModel):
    # None means "same as last time".
    load_kg: float | None = Field(None, ge=0, le=1000)
    reps: int | None = Field(None, ge=1, le=100)
    is_warmup: bool = False


class RoutineExerciseIn(BaseModel):
    exercise_id: int
    rest_seconds: int = Field(120, ge=0, le=900)
    sets: list[RoutineSet] = Field(..., min_length=1, max_length=30)


class RoutineIn(BaseModel):
    name: Name
    exercises: list[RoutineExerciseIn] = Field(..., min_length=1, max_length=40)


class RoutineExerciseOut(RoutineExerciseIn):
    exercise_name: str
    equipment: str | None = None
    is_assisted: bool = False


class RoutineOut(BaseModel):
    id: int
    name: str
    last_performed_on: date | None = None
    exercises: list[RoutineExerciseOut]


class LastTime(BaseModel):
    """What someone did the last time they trained one exercise."""

    exercise_id: int
    performed_on: date
    sets: list[RoutineSet]


# ---------------------------------------------------------------
# Food and bodyweight
# ---------------------------------------------------------------
Meal = Literal["breakfast", "lunch", "snack", "dinner"]


class FoodIn(BaseModel):
    """A custom food. Per 100g, because that is what packets print."""

    name: str = Field(..., min_length=1, max_length=80)
    # 900 is pure fat. Anything above it is a typo or a per-packet number.
    calories_per_100g: float = Field(..., ge=0, le=900)
    protein_per_100g: float = Field(0, ge=0, le=100)
    carbs_per_100g: float = Field(0, ge=0, le=100)
    fat_per_100g: float = Field(0, ge=0, le=100)

    @field_validator("name")
    @classmethod
    def tidy_name(cls, value: str) -> str:
        """Trim stray spaces, so ' Roti ' and 'Roti' are the same food."""
        value = " ".join(value.split())
        if not value:
            raise ValueError("Give the food a name.")
        return value


class FoodOut(FoodIn):
    id: int
    is_custom: bool = False


class NutritionTargets(BaseModel):
    """Daily targets. None means no target, never zero."""

    calories: int | None = Field(None, ge=1200, le=10000)
    protein_g: int | None = Field(None, ge=1, le=1000)
    carbs_g: int | None = Field(None, ge=1, le=2000)
    fat_g: int | None = Field(None, ge=1, le=1000)


class NutritionEntryIn(BaseModel):
    logged_on: date
    food_item_id: int
    quantity_g: float = Field(..., gt=0, le=5000)
    meal: Meal | None = None


class NutritionEntryOut(BaseModel):
    id: int
    meal: Meal | None = None
    food_name: str
    quantity_g: float
    calories: float
    protein_g: float


class NutritionDay(BaseModel):
    """One day of eating. Totals are None when nothing was logged."""

    date: date
    calories: float | None = None
    protein_g: float | None = None
    carbs_g: float | None = None
    fat_g: float | None = None
    targets: NutritionTargets
    entries: list[NutritionEntryOut]
    last_logged_on: DateType | None = None


class BodyweightIn(BaseModel):
    measured_on: date
    # Same limits as the CHECK constraint in migration 0001.
    weight_kg: float = Field(..., gt=20, lt=400)


class BodyweightOut(BodyweightIn):
    pass


# ---------------------------------------------------------------
# AI coach
# ---------------------------------------------------------------
# These models are doing double duty. They validate the response as
# usual -- AND their JSON Schema is sent to the model as the required
# output shape. Change a field here and the model's instructions
# change with it, automatically.


class CoachQuestion(BaseModel):
    question: str = Field(..., min_length=5, max_length=1000)


class ProgramExercise(BaseModel):
    exercise_name: str
    sets: int = Field(..., ge=1, le=20)
    # A string, not an int: real programming says "5" but also "8-10"
    # and "AMRAP". Forcing a number here would throw away information
    # a lifter needs.
    reps: str
    intensity: str = Field(..., description="e.g. '62.5kg', '85% of e1RM', 'RPE 8'")
    notes: str | None = None


class ProgramWeek(BaseModel):
    week_number: int = Field(..., ge=1, le=12)
    focus: str = Field(..., description="What this week is trying to achieve")
    exercises: list[ProgramExercise]


class CoachProgram(BaseModel):
    """A generated training block."""

    diagnosis: str = Field(..., description="What the coach concluded, in plain language")
    # Persisted and shown to the user. An agent that cannot explain
    # itself is one you cannot debug and the user cannot trust.
    reasoning: str = Field(..., description="Why, referencing the actual data")
    target_exercise: str | None = None
    weeks: list[ProgramWeek]
    nutrition_note: str | None = None


class CoachResponse(BaseModel):
    """What the endpoint returns: the program plus an audit trail."""

    id: int
    question: str
    program: CoachProgram
    # Which tools the agent chose to call. This is the difference
    # between a black box and something you can inspect.
    tools_used: list[str]
    model: str
    input_tokens: int
    output_tokens: int


# ---------------------------------------------------------------
# Analytics
# ---------------------------------------------------------------
class ProgressionPoint(BaseModel):
    """One session's strength numbers for a single lift."""

    performed_on: date
    e1rm: float = Field(..., description="Estimated 1RM from the best set (Epley)")
    rolling_e1rm: float = Field(..., description="3-session rolling average")
    change_from_previous: float | None = Field(
        None, description="e1RM change since last session; null for the first"
    )
    best_e1rm_to_date: float
    session_volume: float
    top_weight: float
    # The useful numbers when there is no weight to estimate a 1RM from.
    top_reps: int = Field(..., description="Most reps in one working set")
    assistance: float = Field(
        0, description="Least machine assistance used, in kg; lower is stronger"
    )


class LiftPoint(BaseModel):
    performed_on: date
    e1rm: float
    top_weight: float
    top_reps: int
    assistance: float = 0


class LiftHistory(BaseModel):
    """One lift and its sessions, for drawing many lifts side by side."""

    exercise_id: int
    exercise_name: str
    category: str
    equipment: str | None = None
    points: list[LiftPoint]


class PlateauReport(BaseModel):
    """A lift that has stopped progressing."""

    exercise_id: int
    exercise_name: str
    category: str
    # Surfaced so the user can see WHY a lift was judged on a longer
    # clock. An unexplained threshold looks arbitrary; a visible one
    # looks considered.
    stall_weeks_applied: int = Field(
        ..., description="Isolation lifts are given double the compound window"
    )
    best_e1rm: float
    best_achieved_on: date
    weeks_since_best: float
    recent_best_e1rm: float
    recent_sessions: int
    last_trained_on: date


class MuscleVolumePoint(BaseModel):
    """Weighted volume for one muscle group in one week."""

    week: date
    muscle_group: str
    weighted_volume: float
    working_sets: int


class VolumePoint(BaseModel):
    """One training session's working volume for a single exercise."""

    performed_on: date

    # Declaring these as float is what fixes the "935.00" strings.
    # Postgres NUMERIC arrives in Python as Decimal, which has no JSON
    # equivalent, so FastAPI was serialising it as a string to avoid
    # silently changing the value. Saying float here makes the
    # conversion explicit and intentional.
    #
    # Is losing exactness acceptable? Here, yes: this is a chart
    # value, read once and thrown away. It would NOT be acceptable for
    # money, or for anything written back to the database. Storage
    # stays NUMERIC; only transport is float.
    session_volume: float = Field(..., description="Sum of weight x reps, warmups excluded")
    top_weight: float = Field(..., description="Heaviest working set that session")
