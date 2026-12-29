-- ============================================================
-- Migration 0004 — Hevy import: provenance, sync runs, exercise
-- links, encrypted integration keys, user time zones.
--
-- FROZEN once applied.
--
-- Sources are TEXT with a CHECK rather than an enum. Adding a value to
-- a CHECK is an ordinary migration; adding one to an enum has awkward
-- transaction rules. CSV import later becomes a one-line change here.
-- ============================================================


-- ---- users: time zone ------------------------------------------------
-- Hevy reports times in UTC. A session at 11pm in Vancouver is the next
-- day in UTC, so without the user's zone it would land on the wrong
-- date. IANA names ('America/Vancouver'); validated by the API.
ALTER TABLE users ADD COLUMN timezone TEXT NOT NULL DEFAULT 'UTC';


-- ---- import_runs: one row per sync attempt ---------------------------
-- Written in its own transaction BEFORE the sync starts, so a failed
-- sync still leaves a record of what went wrong.
CREATE TABLE import_runs (
    id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id            BIGINT  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source             TEXT    NOT NULL CHECK (source IN ('hevy')),
    status             TEXT    NOT NULL DEFAULT 'running'
                               CHECK (status IN ('running', 'succeeded', 'failed')),
    started_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at        TIMESTAMPTZ,
    workouts_created   INTEGER NOT NULL DEFAULT 0,
    workouts_updated   INTEGER NOT NULL DEFAULT 0,
    workouts_unchanged INTEGER NOT NULL DEFAULT 0,
    workouts_deleted   INTEGER NOT NULL DEFAULT 0,
    workouts_skipped   INTEGER NOT NULL DEFAULT 0,
    sets_skipped       INTEGER NOT NULL DEFAULT 0,
    exercises_created  INTEGER NOT NULL DEFAULT 0,
    error              TEXT
);
CREATE INDEX import_runs_user_idx ON import_runs (user_id, started_at DESC);


-- ---- workouts: where each one came from ------------------------------
ALTER TABLE workouts
    ADD COLUMN title               TEXT,
    ADD COLUMN source              TEXT NOT NULL DEFAULT 'manual'
                                   CHECK (source IN ('manual', 'hevy')),
    ADD COLUMN external_id         TEXT,
    ADD COLUMN external_updated_at TIMESTAMPTZ,
    ADD COLUMN import_run_id       BIGINT REFERENCES import_runs(id) ON DELETE SET NULL;

-- Imported workouts must carry the source system's ID; manual ones must
-- not. Stops a half-labelled row from ever existing.
ALTER TABLE workouts ADD CONSTRAINT workouts_external_consistency
    CHECK ((source = 'manual') = (external_id IS NULL));

-- THE duplicate guard. The same Hevy workout can only exist once per
-- user, however many times a sync runs -- enforced by the database, so
-- even a bug in the sync code can't create duplicates.
CREATE UNIQUE INDEX workouts_external_idx
    ON workouts (user_id, source, external_id)
    WHERE external_id IS NOT NULL;


-- ---- exercise_links: their exercise ID -> our exercise ---------------
-- Matching on Hevy's stable template ID, never on the title. Titles
-- get renamed; IDs don't.
CREATE TABLE exercise_links (
    user_id        BIGINT  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source         TEXT    NOT NULL CHECK (source IN ('hevy')),
    external_id    TEXT    NOT NULL,
    external_title TEXT    NOT NULL,
    exercise_id    INTEGER NOT NULL REFERENCES exercises(id) ON DELETE CASCADE,
    -- true when the automatic muscle mapping was a guess
    needs_review   BOOLEAN NOT NULL DEFAULT false,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, source, external_id)
);


-- ---- user_integrations: encrypted third-party keys -------------------
-- The API key is encrypted by the application (Fernet) BEFORE it reaches
-- this table, with a key that lives in Parameter Store -- not here.
-- RDS encryption protects the disk; this protects against anything that
-- can read rows: a database dump, a leaked backup, a SQL injection bug.
CREATE TABLE user_integrations (
    user_id           BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider          TEXT   NOT NULL CHECK (provider IN ('hevy')),
    api_key_encrypted TEXT   NOT NULL,
    last_synced_at    TIMESTAMPTZ,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, provider)
);

CREATE TRIGGER user_integrations_set_updated_at
    BEFORE UPDATE ON user_integrations
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();


-- ---- Fix: RESTRICT -> deferred NO ACTION on two foreign keys ---------
-- Deleting a user cascades to BOTH their workouts and their custom
-- exercises. Postgres runs each cascade as its own internal DELETE, one
-- after the other. If the exercises go first, the workout rows still
-- point at them for a moment.
--
-- RESTRICT fails at that moment. Plain NO ACTION fails too: it checks at
-- the end of that internal DELETE, not at the end of yours.
-- DEFERRABLE INITIALLY DEFERRED moves the check to COMMIT, when both
-- cascades have finished and nothing is left dangling.
--
-- Deleting an exercise that logged sets still use is still refused --
-- the error just arrives at COMMIT instead of at the DELETE.
ALTER TABLE workout_exercises
    DROP CONSTRAINT workout_exercises_exercise_id_fkey,
    ADD CONSTRAINT workout_exercises_exercise_id_fkey
        FOREIGN KEY (exercise_id) REFERENCES exercises(id) ON DELETE NO ACTION
        DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE nutrition_entries
    DROP CONSTRAINT nutrition_entries_food_item_id_fkey,
    ADD CONSTRAINT nutrition_entries_food_item_id_fkey
        FOREIGN KEY (food_item_id) REFERENCES food_items(id) ON DELETE NO ACTION
        DEFERRABLE INITIALLY DEFERRED;
