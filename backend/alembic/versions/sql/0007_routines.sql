-- ============================================================
-- Migration 0007 — Routines, and workouts recorded live from one.
--
-- FROZEN once applied.
-- ============================================================


-- ---- routines --------------------------------------------------------
-- A plan: "Push", with its exercises and sets. The same three levels as
-- workouts -> workout_exercises -> sets, on purpose, but separate tables.
-- One table with an is_template flag would mean every analytics query has
-- to remember to filter plans out, and one of them would forget.
CREATE TABLE routines (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name       TEXT   NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX routines_user_idx ON routines (user_id);

CREATE TRIGGER routines_set_updated_at
    BEFORE UPDATE ON routines
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();


CREATE TABLE routine_exercises (
    id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    routine_id   BIGINT   NOT NULL REFERENCES routines(id) ON DELETE CASCADE,
    -- Deferred for the reason explained in 0004: deleting a user removes
    -- their routines and their custom exercises in separate steps.
    exercise_id  INTEGER  NOT NULL REFERENCES exercises(id) ON DELETE NO ACTION
                          DEFERRABLE INITIALLY DEFERRED,
    order_index  SMALLINT NOT NULL CHECK (order_index >= 0),
    rest_seconds SMALLINT NOT NULL DEFAULT 120 CHECK (rest_seconds BETWEEN 0 AND 900),
    CONSTRAINT routine_exercises_order_key UNIQUE (routine_id, order_index)
);


CREATE TABLE routine_sets (
    id                  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    routine_exercise_id BIGINT   NOT NULL REFERENCES routine_exercises(id) ON DELETE CASCADE,
    set_number          SMALLINT NOT NULL CHECK (set_number > 0),
    -- "Load", not "weight": on an assisted machine the number is how much
    -- it helps. Which of the two it means depends on the exercise.
    --
    -- NULL means "whatever I did last time", which is how most people plan.
    load_kg             NUMERIC(6,2) CHECK (load_kg >= 0),
    reps                SMALLINT     CHECK (reps BETWEEN 1 AND 100),
    is_warmup           BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT routine_sets_number_key UNIQUE (routine_exercise_id, set_number)
);


-- ---- workouts: where a live one came from ----------------------------
-- SET NULL, not CASCADE. Deleting a plan must never delete the training
-- that was done from it.
ALTER TABLE workouts
    ADD COLUMN routine_id BIGINT REFERENCES routines(id) ON DELETE SET NULL,
    ADD COLUMN client_key UUID;
CREATE INDEX workouts_routine_idx ON workouts (routine_id) WHERE routine_id IS NOT NULL;

-- Gym signal is bad. A workout can be saved here while the reply saying so
-- never reaches the phone, and then "Try again" would save it twice. The
-- phone makes up a key when the workout starts and sends it every time;
-- the database allows each key once.
CREATE UNIQUE INDEX workouts_client_key_idx
    ON workouts (user_id, client_key)
    WHERE client_key IS NOT NULL;
