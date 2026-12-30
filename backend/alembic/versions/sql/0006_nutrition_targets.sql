-- ============================================================
-- Migration 0006 — Daily nutrition targets, and which meal a food
-- belonged to. Everything the Fuel panel on the Today screen needs
-- that the schema could not hold yet.
--
-- FROZEN once applied.
-- ============================================================


-- ---- users: daily targets --------------------------------------------
-- All nullable. NULL means "never set", and the screen shows what was
-- eaten with nothing to compare it to. A default would be worse: the app
-- would be judging people against a number nobody chose.
--
-- On users rather than a targets table because there is exactly one set
-- per person and no history is kept. If old targets ever need to be
-- compared against old days, that is when it becomes its own table.
ALTER TABLE users
    ADD COLUMN target_calories  INTEGER
        CHECK (target_calories  BETWEEN 1200 AND 10000),
    ADD COLUMN target_protein_g INTEGER
        CHECK (target_protein_g BETWEEN 1 AND 1000),
    ADD COLUMN target_carbs_g   INTEGER
        CHECK (target_carbs_g   BETWEEN 1 AND 2000),
    ADD COLUMN target_fat_g     INTEGER
        CHECK (target_fat_g     BETWEEN 1 AND 1000);


-- ---- nutrition_entries: the meal -------------------------------------
-- Stored, not worked out from consumed_at. "Lunch" at 4pm is lunch if the
-- person says it is; no rule about hours gets that right. This is a fact
-- only they know, so it is not a derived value.
ALTER TABLE nutrition_entries
    ADD COLUMN meal TEXT
        CHECK (meal IN ('breakfast', 'lunch', 'snack', 'dinner'));


-- ---- food_items: one custom food per name ----------------------------
-- 0001 made global names unique but left custom ones open, so the same
-- person could save "Roti" twice with different macros and never know
-- which one they were logging. Mirrors exercises_custom_name_idx.
CREATE UNIQUE INDEX food_items_custom_name_idx
    ON food_items (created_by_user_id, lower(name))
    WHERE created_by_user_id IS NOT NULL;
