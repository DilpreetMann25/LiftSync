-- ============================================================
-- Migration 0005 — Assisted lifts: keep the machine's help apart
-- from the weight lifted.
--
-- FROZEN once applied.
--
-- On an assisted dip or pull-up, the number you log is how much the
-- machine HELPS. 40 kg is easier than 20 kg. Stored in weight_kg it
-- read backwards: getting stronger looked like getting weaker, and the
-- help was added to training volume as if it had been lifted.
-- ============================================================


-- ---- sets: the help gets its own column ------------------------------
-- weight_kg keeps ONE meaning everywhere: load added on top of the body.
-- For an assisted set that is zero, so every query already built on
-- weight_kg or volume_kg becomes right without being touched.
--
-- Nothing is lost. With a bodyweight on file, the true load is
--     bodyweight + weight_kg - assistance_kg
ALTER TABLE sets
    ADD COLUMN assistance_kg NUMERIC(6,2) NOT NULL DEFAULT 0
        CHECK (assistance_kg >= 0);

-- A set is helped or loaded, never both.
ALTER TABLE sets ADD CONSTRAINT sets_assisted_has_no_load
    CHECK (assistance_kg = 0 OR weight_kg = 0);


-- ---- exercise_links: remember what kind of exercise it is ------------
-- Hevy's own type, e.g. 'weight_reps' or 'bodyweight_assisted_reps'.
-- NULL means "linked before this column existed"; the next sync looks
-- it up once and fills it in.
ALTER TABLE exercise_links ADD COLUMN external_type TEXT;


-- ---- v_set_details: expose the new column ----------------------------
-- CREATE OR REPLACE VIEW may only ADD columns, and only at the end.
CREATE OR REPLACE VIEW v_set_details AS
SELECT
    s.id              AS set_id,
    w.user_id,
    w.id              AS workout_id,
    w.performed_on,
    we.id             AS workout_exercise_id,
    we.order_index,
    we.superset_group,
    e.id              AS exercise_id,
    e.name            AS exercise_name,
    e.category,
    s.set_number,
    s.weight_kg,
    s.reps,
    s.rpe,
    s.is_warmup,
    s.volume_kg,
    s.assistance_kg
FROM sets s
JOIN workout_exercises we ON we.id = s.workout_exercise_id
JOIN workouts          w  ON w.id  = we.workout_id
JOIN exercises         e  ON e.id  = we.exercise_id;


-- ---- Re-read workouts that were already imported ---------------------
-- This migration can't tell which imported sets were assisted; only Hevy
-- knows. Clearing the saved version makes each workout look changed, so
-- the next sync rewrites it with the help in the right column.
UPDATE workouts SET external_updated_at = NULL WHERE source = 'hevy';
