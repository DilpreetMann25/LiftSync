/**
 * Run with: npm test
 *
 * Node's built-in test runner, so there is nothing extra to install. It
 * covers the rules (what counts as a best, what a typed line means), not
 * how things look.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { mealForHour, readEntry } from "../src/lib/ask.js";
import { coachNote } from "../src/lib/coachNote.js";
import { addDays, daysBetween, isISODate, weekStart } from "../src/lib/dates.js";
import { niceTicks } from "../src/lib/scale.js";
import { METRICS, liftKind, markBests, topSetId, weeklyVolume } from "../src/lib/training.js";
import { makeUnits } from "../src/lib/units.js";

const point = (e1rm, extra = {}) => ({ e1rm, top_weight: 60, top_reps: 5, assistance: 0, ...extra });

test("matching an old best is not a new best", () => {
  const marked = markBests([67.1, 70, 70, 68, 70].map((n) => point(n)), METRICS.loaded);
  assert.deepEqual(marked.map((p) => p.isBest), [false, true, false, false, false]);
});

test("on assisted lifts, less help is the new best", () => {
  const points = [30, 20, 25].map((assistance) => point(0, { top_weight: 0, assistance }));
  assert.equal(liftKind(points), "assisted");
  assert.deepEqual(markBests(points, METRICS.assisted).map((p) => p.isBest), [false, true, false]);
});

test("the top set ignores warm-ups and stays plain when there is only one", () => {
  const set = (id, weight_kg, reps, is_warmup = false) => ({ id, weight_kg, reps, is_warmup, assistance_kg: 0 });
  assert.equal(topSetId([set(1, 100, 10, true), set(2, 80, 5), set(3, 80, 6)]), 3);
  assert.equal(topSetId([set(1, 40, 5, true), set(2, 80, 5)]), null);
});

test("weekly volume counts each workout once and keeps empty weeks", () => {
  const workouts = [
    { performed_on: "2026-12-21", total_volume_kg: 1000 }, // Monday
    { performed_on: "2026-12-27", total_volume_kg: 500 }, // Sunday, same week
    { performed_on: "2026-12-07", total_volume_kg: 200 },
  ];
  assert.deepEqual(
    weeklyVolume(workouts, 4, "2026-12-29").map((w) => w.volume),
    [200, 0, 1500, 0]
  );
});

test("dates survive month ends and clock changes", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(daysBetween("2026-03-07", "2026-03-09"), 2); // clocks go forward
  assert.equal(weekStart("2026-12-27"), "2026-12-21"); // Sunday belongs to the Monday before
  assert.equal(isISODate("2026-02-31"), false);
  assert.equal(isISODate(null), false);
});

test("axis numbers are round and cover the data", () => {
  assert.deepEqual(niceTicks(62, 105), [60, 80, 100, 120]);
  assert.ok(niceTicks(70, 70).length >= 2);
});

const foods = ["Chicken Breast (raw)", "White Rice (cooked)", "Whole Eggs", "Egg Whites", "Banana"].map(
  (name, id) => ({ id, name })
);
const read = (text, options) => readEntry(text, { foods, hour: 12, ...options });

test("the bar reads foods, with or without filler words", () => {
  const entry = read("I had 200g of chicken for dinner");
  assert.equal(entry.kind, "food");
  assert.equal(entry.food.name, "Chicken Breast (raw)");
  assert.equal(entry.grams, 200);
  assert.equal(entry.meal, "dinner");
  assert.equal(read("rice 0.3 kg").grams, 300);
  assert.equal(read("150 g egg whites").food.name, "Egg Whites");
});

test("the bar never logs a food without an amount", () => {
  assert.equal(read("banana").kind, "needs-amount");
  assert.equal(read("200g pizza").kind, "unknown-food");
});

test("the bar reads bodyweight in the lifter's units", () => {
  assert.deepEqual(read("weighed 78.4"), { kind: "bodyweight", kg: 78.4 });
  assert.ok(Math.abs(read("bw 180", { unit: "lb" }).kg - 81.65) < 0.01);
  assert.deepEqual(read("78.4 kg"), { kind: "bodyweight", kg: 78.4 });
});

test("everything else is a question", () => {
  assert.equal(read("why is my bench stuck").kind, "question");
  assert.equal(read("is 200g chicken enough protein?").kind, "question");
  assert.equal(read("hm"), null);
});

test("meals follow the clock", () => {
  assert.deepEqual([8, 12, 16, 20].map(mealForHour), ["breakfast", "lunch", "snack", "dinner"]);
});

test("the coach's line only says what the numbers show", () => {
  const day = { workouts: [], nutrition: null, plateaus: [], isToday: false };
  assert.equal(coachNote(day), "Rest day.");
  assert.equal(
    coachNote({
      ...day,
      workouts: [{ exercises: [{ exercise_name: "Bench Press", is_best: true }] }],
      nutrition: { protein_g: 130, targets: { protein_g: 170 } },
      plateaus: [{ exercise_name: "Overhead Press", weeks_since_best: 4.3 }],
    }),
    "New best on Bench Press. Protein came in 40 g short. Overhead Press has gone 4 weeks without a new best."
  );
});

test("pounds round-trip through kilograms", () => {
  const units = makeUnits("imperial");
  assert.equal(units.weight(units.toKg(135).toFixed(2)), "135 lb");
});
