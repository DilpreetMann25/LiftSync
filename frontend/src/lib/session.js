/**
 * The rules of a workout in progress.
 *
 * Every function takes the session and returns a new one, without touching
 * the screen, the clock or the network. Times are passed in. That is what
 * lets a whole workout be tested in a millisecond (test/session.test.js).
 *
 *   session = {
 *     id          made up at the start; the server saves each id once
 *     title, routineId, startedAt
 *     at          key of the set being done now, or null when all are done
 *     rest        { from, until } in milliseconds, or null
 *     exercises:  [{ key, exerciseId, name, equipment, assisted, rest, last,
 *                    sets: [{ key, load, reps, warmup, doneAt, plan }] }]
 *   }
 *
 * `load` is always kilograms, whatever is on screen. On assisted machines
 * it is the help given, which is why it isn't called weight.
 */

/** Blank weight is normal on these. Our word for it, and Hevy's. */
const NO_WEIGHT_NEEDED = ["bodyweight", "none"];
export const needsWeight = (exercise) => !NO_WEIGHT_NEEDED.includes(exercise.equipment);

/** Nobody rests three minutes after an empty bar. */
const WARMUP_REST = 60;
export const DEFAULT_REST = { compound: 120, other: 90 };

/** A pause longer than this means the phone was forgotten, not a long rest. */
const FORGOTTEN_AFTER = 45 * 60_000;

// Only has to be unique within one session.
let counter = 0;
const newKey = () => `${Date.now().toString(36)}-${(counter++).toString(36)}`;

// ---------------------------------------------------------------
// Looking things up
// ---------------------------------------------------------------
const allSets = (session) => session.exercises.flatMap((e) => e.sets);

/** The set with that key and the exercise it belongs to, or null. */
export function locate(session, setKey) {
  for (const exercise of session.exercises) {
    const index = exercise.sets.findIndex((s) => s.key === setKey);
    if (index >= 0) return { exercise, set: exercise.sets[index], index };
  }
  return null;
}

/**
 * The set to do after this one: the next unfinished one in order, or, at
 * the end, the first one that was skipped earlier. Null when none are left.
 */
export function nextSet(session, setKey) {
  const sets = allSets(session);
  const from = sets.findIndex((s) => s.key === setKey);
  const open = (s) => s.doneAt === null && s.key !== setKey;
  return (sets.slice(from + 1).find(open) ?? sets.find(open))?.key ?? null;
}

/** "Set 2 of 4", counting warm-ups separately, as people do. */
export function position({ exercise, set }) {
  const alike = exercise.sets.filter((s) => s.warmup === set.warmup);
  const kind = set.warmup ? "Warm-up" : "Set";
  return `${kind} ${alike.indexOf(set) + 1} of ${alike.length}`;
}

export function totals(session) {
  let sets = 0;
  let volume = 0;
  let left = 0;
  for (const exercise of session.exercises) {
    for (const set of exercise.sets) {
      if (set.doneAt === null) left += 1;
      else if (!set.warmup) {
        sets += 1;
        if (!exercise.assisted) volume += (set.load ?? 0) * set.reps;
      }
    }
  }
  return { sets, volume, left };
}

// ---------------------------------------------------------------
// Building a session
// ---------------------------------------------------------------
/**
 * What was done last time for the same set: first warm-up against first
 * warm-up, third working set against third. Past the end, the last one.
 */
export function lastTimeFor(last, sets, index) {
  if (!last) return null;
  const { warmup } = sets[index];
  const alike = last.sets.filter((s) => s.is_warmup === warmup);
  const nth = sets.slice(0, index).filter((s) => s.warmup === warmup).length;
  return alike[Math.min(nth, alike.length - 1)] ?? null;
}

const blankSet = (fields = {}) => ({
  key: newKey(),
  load: null,
  reps: null,
  warmup: false,
  doneAt: null,
  plan: null,
  ...fields,
});

/** An exercise from a routine. Blanks in the plan are filled from last time. */
function fromRoutine(planned, last) {
  const sets = planned.sets.map((s) =>
    blankSet({ warmup: s.is_warmup, plan: { load: s.load_kg, reps: s.reps } })
  );
  return {
    key: newKey(),
    exerciseId: planned.exercise_id,
    name: planned.exercise_name,
    equipment: planned.equipment,
    assisted: planned.is_assisted,
    rest: planned.rest_seconds,
    last,
    sets: sets.map((set, i) => {
      const before = lastTimeFor(last, sets, i);
      return {
        ...set,
        load: set.plan.load ?? before?.load_kg ?? null,
        reps: set.plan.reps ?? before?.reps ?? null,
      };
    }),
  };
}

/** An exercise added by hand: the same sets as last time, or three empty ones. */
function fromLibrary(exercise, last) {
  const sets = last
    ? last.sets.map((s) => blankSet({ load: s.load_kg, reps: s.reps, warmup: s.is_warmup }))
    : [blankSet(), blankSet(), blankSet()];
  return {
    key: newKey(),
    exerciseId: exercise.id,
    name: exercise.name,
    equipment: exercise.equipment,
    assisted: exercise.is_assisted,
    rest: DEFAULT_REST[exercise.category] ?? DEFAULT_REST.other,
    last,
    sets,
  };
}

/** `lastTimes` is the API's answer: [{ exercise_id, performed_on, sets }]. */
export function startSession({ id, now, routine = null, lastTimes = [] }) {
  const last = new Map(lastTimes.map((l) => [l.exercise_id, l]));
  const exercises = (routine?.exercises ?? []).map((e) =>
    fromRoutine(e, last.get(e.exercise_id) ?? null)
  );
  const session = {
    id,
    routineId: routine?.id ?? null,
    title: routine?.name ?? "",
    startedAt: now,
    at: exercises[0]?.sets[0]?.key ?? null,
    rest: null,
    exercises,
  };
  // Kept to tell, at the end, whether today was different from the plan.
  return { ...session, planned: JSON.stringify(routineFrom(session)) };
}

// ---------------------------------------------------------------
// During the workout
// ---------------------------------------------------------------
const changeExercise = (session, key, change) => ({
  ...session,
  exercises: session.exercises.map((e) => (e.key === key ? change(e) : e)),
});

const changeSet = (session, setKey, change) => ({
  ...session,
  exercises: session.exercises.map((e) =>
    e.sets.some((s) => s.key === setKey)
      ? { ...e, sets: e.sets.map((s) => (s.key === setKey ? { ...s, ...change } : s)) }
      : e
  ),
});

/** Why a set can't be marked done yet, in words, or null. */
export function missingFrom({ exercise, set }) {
  if (set.load === null && needsWeight(exercise)) {
    return exercise.assisted ? "Add how much the machine helped." : "Add a weight first, or 0 for none.";
  }
  return set.reps > 0 ? null : "Add your reps first.";
}

/** Done: tick it off, start the rest, move to the next set. */
export function completeSet(session, setKey, now) {
  const { exercise, set } = locate(session, setKey);
  const next = nextSet(session, setKey);
  const seconds = set.warmup ? Math.min(exercise.rest, WARMUP_REST) : exercise.rest;
  return {
    ...changeSet(session, setKey, { doneAt: now }),
    at: next,
    // No rest after the very last set: there is nothing to rest for.
    rest: next && seconds > 0 ? { from: now, until: now + seconds * 1000 } : null,
  };
}

export const reopenSet = (session, setKey) => ({
  ...changeSet(session, setKey, { doneAt: null }),
  at: setKey,
  rest: null,
});

export const goToSet = (session, setKey) => ({ ...session, at: setKey });

/**
 * Change the numbers on a set.
 *
 * A new weight carries on to the later sets that had the old one, because
 * "today I'm doing 87.5" is said once, not four times. Sets already done,
 * warm-ups, and sets planned at a different weight are left alone.
 */
export function editSet(session, setKey, change) {
  const { exercise, set, index } = locate(session, setKey);
  const updated = changeSet(session, setKey, change);
  if (!("load" in change) || set.doneAt !== null) return updated;

  return changeExercise(updated, exercise.key, (e) => ({
    ...e,
    sets: e.sets.map((s, i) =>
      i > index && s.doneAt === null && s.warmup === set.warmup && s.load === set.load
        ? { ...s, load: change.load }
        : s
    ),
  }));
}

/** One more like the last one. */
export function addSet(session, exerciseKey) {
  const { sets } = session.exercises.find((e) => e.key === exerciseKey);
  const previous = sets.at(-1);
  const added = blankSet(previous && { load: previous.load, reps: previous.reps });
  const updated = changeExercise(session, exerciseKey, (e) => ({ ...e, sets: [...e.sets, added] }));
  return { ...updated, at: session.at ?? added.key };
}

/** If the current set just disappeared, move on to one that still exists. */
function keepPlace(before, after) {
  if (before.at === null || locate(after, before.at)) return after;
  let at = before.at;
  do at = nextSet(before, at);
  while (at !== null && at !== before.at && !locate(after, at));
  return { ...after, at: at !== null && locate(after, at) ? at : null, rest: null };
}

export function removeSet(session, setKey) {
  const { exercise } = locate(session, setKey);
  // The last set takes the exercise with it. An empty one means nothing.
  if (exercise.sets.length === 1) return removeExercise(session, exercise.key);
  return keepPlace(
    session,
    changeExercise(session, exercise.key, (e) => ({
      ...e,
      sets: e.sets.filter((s) => s.key !== setKey),
    }))
  );
}

export function addExercise(session, exercise, last = null) {
  const added = fromLibrary(exercise, last);
  return {
    ...session,
    exercises: [...session.exercises, added],
    at: session.at ?? added.sets[0].key,
  };
}

export const removeExercise = (session, key) =>
  keepPlace(session, { ...session, exercises: session.exercises.filter((e) => e.key !== key) });

/** The bench is taken: do something else first. `by` is -1 or 1. */
export function moveExercise(session, key, by) {
  const from = session.exercises.findIndex((e) => e.key === key);
  const to = from + by;
  if (to < 0 || to >= session.exercises.length) return session;
  const exercises = [...session.exercises];
  [exercises[from], exercises[to]] = [exercises[to], exercises[from]];
  return { ...session, exercises };
}

export const setRestTime = (session, key, seconds) =>
  changeExercise(session, key, (e) => ({ ...e, rest: seconds }));

export const skipRest = (session) => ({ ...session, rest: null });

/** Shorter or longer by some seconds. Taking off more than is left ends it. */
export function changeRest(session, seconds, now) {
  if (!session.rest) return session;
  const until = session.rest.until + seconds * 1000;
  return { ...session, rest: until > now ? { ...session.rest, until } : null };
}

export const rename = (session, title) => ({ ...session, title });

// ---------------------------------------------------------------
// Finishing
// ---------------------------------------------------------------
/** When it really ended, for someone who remembers to press Finish at home. */
export function endTime(session, now) {
  const lastDone = Math.max(...allSets(session).map((s) => s.doneAt ?? 0));
  return lastDone > 0 && now - lastDone > FORGOTTEN_AFTER ? lastDone : now;
}

/** The request that saves it. Only sets marked done count. */
export function workoutFrom(session, { performedOn, notes, now }) {
  return {
    client_key: session.id,
    routine_id: session.routineId,
    title: session.title.trim() || null,
    notes: notes.trim() || null,
    performed_on: performedOn,
    started_at: new Date(session.startedAt).toISOString(),
    ended_at: new Date(endTime(session, now)).toISOString(),
    exercises: session.exercises
      .map((e) => ({
        exercise_id: e.exerciseId,
        sets: e.sets
          .filter((s) => s.doneAt !== null)
          .map((s) => ({
            weight_kg: e.assisted ? 0 : (s.load ?? 0),
            assistance_kg: e.assisted ? (s.load ?? 0) : 0,
            reps: s.reps,
            is_warmup: s.warmup,
          })),
      }))
      .filter((e) => e.sets.length > 0),
  };
}

/**
 * Today's workout as a plan for next time.
 *
 * A number the plan left blank stays blank. Blank means "same as last
 * time", which already follows today; writing today's number over it would
 * quietly freeze it there.
 */
export function routineFrom(session, name = session.title) {
  const keep = (set, field) => (set.plan && set.plan[field] === null ? null : set[field]);
  return {
    name,
    exercises: session.exercises.map((e) => ({
      exercise_id: e.exerciseId,
      rest_seconds: e.rest,
      sets: e.sets.map((s) => ({
        load_kg: keep(s, "load"),
        reps: keep(s, "reps"),
        is_warmup: s.warmup,
      })),
    })),
  };
}

/** Whether saving it back to the routine would change anything but the name. */
export function differsFromPlan(session) {
  if (session.routineId === null) return false;
  const { exercises } = JSON.parse(session.planned);
  return JSON.stringify(routineFrom(session).exercises) !== JSON.stringify(exercises);
}
