/** A whole workout, without a browser. Run with: npm test */

import assert from "node:assert/strict";
import { test } from "node:test";
import { clock, restLabel } from "../src/lib/clock.js";
import * as S from "../src/lib/session.js";
import { makeUnits } from "../src/lib/units.js";

const set = (load_kg, reps, is_warmup = false) => ({ load_kg, reps, is_warmup });
const PUSH = {
  id: 7,
  name: "Push",
  exercises: [
    {
      exercise_id: 1, exercise_name: "Bench Press", equipment: "barbell", is_assisted: false,
      rest_seconds: 180, sets: [set(40, 8, true), set(null, 5), set(null, 5), set(null, 5)],
    },
    {
      exercise_id: 2, exercise_name: "Dip", equipment: "bodyweight", is_assisted: false,
      rest_seconds: 90, sets: [set(null, 10)],
    },
  ],
};
const LAST = [{ exercise_id: 1, performed_on: "2026-12-21", sets: [set(40, 8, true), set(85, 5), set(85, 4)] }];

const start = () => S.startSession({ id: "k", now: 1000, routine: PUSH, lastTimes: LAST });
const loads = (session, i = 0) => session.exercises[i].sets.map((s) => s.load);
const now = (session) => S.locate(session, session.at);
/** Press Done on whatever set is up. */
const done = (session, at = 2000) => S.completeSet(session, session.at, at);

test("blanks in the plan are filled from last time, set by set", () => {
  // The third working set has no match, so it follows the last one there was.
  assert.deepEqual(loads(start()), [40, 85, 85, 85]);
  assert.equal(start().exercises[0].sets[2].reps, 5); // the plan's reps win over last time's 4
});

test("done moves to the next set, then the next exercise, then finishes", () => {
  let s = start();
  const seen = [];
  while (s.at) {
    seen.push(`${now(s).exercise.name}, ${S.position(now(s))}`);
    s = done(s);
  }
  assert.deepEqual(seen, [
    "Bench Press, Warm-up 1 of 1", "Bench Press, Set 1 of 3", "Bench Press, Set 2 of 3",
    "Bench Press, Set 3 of 3", "Dip, Set 1 of 1",
  ]);
  assert.equal(s.rest, null); // nothing left to rest for
});

test("a skipped set comes back at the end", () => {
  let s = start();
  const skipped = s.at;
  s = S.goToSet(s, s.exercises[0].sets[1].key);
  for (let i = 0; i < 4; i++) s = done(s);
  assert.equal(s.at, skipped);
});

test("rest uses the exercise's own time, and less after a warm-up", () => {
  let s = done(start(), 10_000);
  assert.equal(s.rest.until, 70_000);
  s = done(s, 100_000);
  assert.equal(s.rest.until, 280_000);
  assert.equal(S.changeRest(s, 15, 100_000).rest.until, 295_000);
  assert.equal(S.changeRest(s, -15, 270_000).rest, null); // more than was left
});

test("a new weight carries to later sets that shared the old one", () => {
  let s = done(done(start())); // on working set 2
  s = S.editSet(s, s.at, { load: 87.5 });
  assert.deepEqual(loads(s), [40, 85, 87.5, 87.5]);
  // Correcting a finished set changes only that set.
  s = S.editSet(s, s.exercises[0].sets[1].key, { load: 86 });
  assert.deepEqual(loads(s), [40, 86, 87.5, 87.5]);
});

test("a set needs a weight unless it's a bodyweight lift", () => {
  const s = S.startSession({ id: "k", now: 0, routine: PUSH });
  const [, bench] = s.exercises[0].sets;
  assert.match(S.missingFrom(S.locate(s, bench.key)), /weight/);
  assert.equal(S.missingFrom(S.locate(s, s.exercises[1].sets[0].key)), null);
});

test("removing the current set or exercise never strands you", () => {
  let s = done(start());
  s = S.removeSet(s, s.at);
  assert.equal(S.position(now(s)), "Set 1 of 2");
  s = S.removeExercise(s, s.exercises[0].key);
  assert.equal(now(s).exercise.name, "Dip");
  s = S.removeSet(s, s.at); // its only set, so the exercise goes too
  assert.deepEqual([s.exercises.length, s.at], [0, null]);
});

test("removing the last open set lands on one skipped earlier", () => {
  let s = start();
  const first = s.at;
  s = S.goToSet(s, s.exercises[1].sets[0].key);
  s = S.removeExercise(s, s.exercises[1].key);
  assert.equal(s.at, first);
});

test("an exercise added mid-workout copies last time", () => {
  const row = { id: 9, name: "Row", equipment: "barbell", category: "compound", is_assisted: false };
  let s = S.addExercise(S.startSession({ id: "k", now: 0 }), row, { sets: [set(70, 8), set(70, 7)] });
  assert.deepEqual(loads(s), [70, 70]);
  assert.equal(now(s).exercise.name, "Row"); // an empty workout goes straight to it
  s = S.addSet(s, s.exercises[0].key);
  assert.deepEqual(s.exercises[0].sets.map((x) => x.reps), [8, 7, 7]);
  assert.equal(S.addExercise(s, row).exercises[1].sets.length, 3); // never done before
});

test("only finished sets are saved, and help is kept apart from weight", () => {
  const assisted = { ...PUSH, exercises: [{ ...PUSH.exercises[1], is_assisted: true, sets: [set(20, 8), set(20, 8)] }] };
  const s = done(S.startSession({ id: "k", now: 0, routine: assisted }), 60_000);
  const saved = S.workoutFrom(s, { performedOn: "2026-12-29", notes: " ", now: 120_000 });
  assert.deepEqual(saved.exercises, [
    { exercise_id: 2, sets: [{ weight_kg: 0, assistance_kg: 20, reps: 8, is_warmup: false }] },
  ]);
  assert.equal(saved.notes, null);
  assert.deepEqual(S.totals(s), { sets: 1, volume: 0, left: 1 });
});

test("finishing hours late uses the time of the last set", () => {
  const s = done(start(), 60_000);
  assert.equal(S.endTime(s, 20 * 60_000), 20 * 60_000);
  assert.equal(S.endTime(s, 5 * 3_600_000), 60_000);
});

test("the routine is only offered an update when the plan really changed", () => {
  let s = start();
  assert.equal(S.differsFromPlan(s), false);
  // 87.5 instead of 85, but the plan said "same as last time". Still does.
  s = S.editSet(s, s.exercises[0].sets[1].key, { load: 87.5 });
  assert.equal(S.differsFromPlan(s), false);
  assert.equal(S.routineFrom(s).exercises[0].sets[1].load_kg, null);
  s = S.editSet(s, s.exercises[0].sets[1].key, { reps: 6 });
  assert.equal(S.differsFromPlan(s), true);
  const other = start();
  assert.equal(S.differsFromPlan(S.addSet(other, other.exercises[0].key)), true);
});

test("times read the way people say them", () => {
  assert.deepEqual([0, 95, 3725, -4].map(clock), ["0:00", "1:35", "1:02:05", "0:00"]);
  assert.deepEqual([0, 45, 120, 150].map(restLabel), ["No rest", "45 s", "2 min", "2 min 30"]);
});

test("one plate up or down lands on a round number", () => {
  const kg = makeUnits("metric");
  assert.deepEqual([kg.nudge(61, 1), kg.nudge(60, 1), kg.nudge(60, -1), kg.nudge(null, 1), kg.nudge(0, -1)], [62.5, 62.5, 57.5, 2.5, 0]);
  const lb = makeUnits("imperial");
  // 61.23 is 135 lb after the database has rounded it.
  assert.deepEqual([lb.figure(lb.nudge(61.23, 1)), lb.figure(lb.nudge(61.23, -1))], ["140", "130"]);
});
