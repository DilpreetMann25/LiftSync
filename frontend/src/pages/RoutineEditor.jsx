/** Make or change a routine. */

import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import ExercisePicker from "../components/ExercisePicker";
import LoadInput, { RepsInput } from "../components/LoadInput";
import { Page } from "../components/Shell";
import RestSelect from "../components/RestSelect";
import { Button, Field, Loading, PageTitle, Problem, TextButton, buttonClass, fieldClass } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useUnits } from "../context/useUnits";
import { api } from "../lib/api";
import { DEFAULT_REST } from "../lib/session";

let counter = 0;
const withKey = (item) => ({ ...item, key: `r${counter++}` });

const EMPTY = { name: "", exercises: [] };

/** A workout already done, as the start of a routine. Weights are left out:
    a blank means "same as last time", which is that workout anyway. */
async function fromWorkout(id) {
  const workout = await api.workout(id);
  const exercises = await api.exercises();
  const known = new Map(exercises.map((e) => [e.id, e]));
  return {
    name: workout.title ?? "",
    exercises: workout.exercises
      .filter((e) => e.sets.length)
      .map((e) => ({
        exercise_id: e.exercise_id,
        exercise_name: e.exercise_name,
        equipment: known.get(e.exercise_id)?.equipment,
        is_assisted: known.get(e.exercise_id)?.is_assisted ?? false,
        rest_seconds: DEFAULT_REST[known.get(e.exercise_id)?.category] ?? DEFAULT_REST.other,
        sets: e.sets.map((s) => ({ load_kg: null, reps: s.reps, is_warmup: s.is_warmup })),
      })),
  };
}

async function load(id, from) {
  if (id) {
    const routine = (await api.routines()).find((r) => r.id === Number(id));
    if (!routine) throw new Error("That routine no longer exists.");
    return routine;
  }
  return from ? fromWorkout(from) : EMPTY;
}

export default function RoutineEditor() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const from = params.get("from");
  // key: going from one routine to another starts clean.
  return <Editor key={id ?? `new-${from}`} id={id} from={from} />;
}

function Editor({ id, from }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const units = useUnits();
  const [routine, setRoutine] = useState(null);
  const [failed, setFailed] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState(null);

  // Kept until saved, so a tap on the wrong tab doesn't cost ten minutes.
  const draftKey = `liftsync_routine_${user.id}_${id ?? `new${from ?? ""}`}`;

  useEffect(() => {
    let ignore = false;
    setFailed(null);
    const draft = JSON.parse(sessionStorage.getItem(draftKey) ?? "null");
    (draft ? Promise.resolve(draft) : load(id, from))
      .then(({ name, exercises }) => {
        if (ignore) return;
        setRoutine({
          name,
          exercises: exercises.map((e) => withKey({ ...e, sets: e.sets.map(withKey) })),
        });
      })
      .catch((err) => !ignore && setFailed(err));
    return () => {
      ignore = true;
    };
  }, [id, from, draftKey, attempt]);

  // Only what someone changed is kept. Saving the freshly loaded version too
  // would hide later edits made somewhere else.
  const touched = useRef(false);
  useEffect(() => {
    if (touched.current) sessionStorage.setItem(draftKey, JSON.stringify(routine));
  }, [draftKey, routine]);

  function update(change) {
    touched.current = true;
    setRoutine((current) => ({ ...current, ...change(current) }));
  }

  const editExercise = (key, change) =>
    update((r) => ({
      exercises: r.exercises.map((e) => (e.key === key ? { ...e, ...change(e) } : e)),
    }));

  const move = (index, by) =>
    update((r) => {
      const exercises = [...r.exercises];
      [exercises[index], exercises[index + by]] = [exercises[index + by], exercises[index]];
      return { exercises };
    });

  function add(exercise) {
    setPicking(false);
    update((r) => ({
      exercises: [
        ...r.exercises,
        withKey({
          exercise_id: exercise.id,
          exercise_name: exercise.name,
          equipment: exercise.equipment,
          is_assisted: exercise.is_assisted,
          rest_seconds: DEFAULT_REST[exercise.category] ?? DEFAULT_REST.other,
          sets: [1, 2, 3].map(() => withKey({ load_kg: null, reps: null, is_warmup: false })),
        }),
      ],
    }));
  }

  function forgetDraft() {
    touched.current = false;
    sessionStorage.removeItem(draftKey);
  }

  async function save() {
    if (!routine.name.trim()) return setError("Give the routine a name first.");
    if (!routine.exercises.length) return setError("Add at least one exercise first.");
    setSaving(true);
    setError(null);
    try {
      await api.saveRoutine(
        {
          name: routine.name,
          exercises: routine.exercises.map((e) => ({
            exercise_id: e.exercise_id,
            rest_seconds: e.rest_seconds,
            sets: e.sets.map(({ load_kg, reps, is_warmup }) => ({ load_kg, reps, is_warmup })),
          })),
        },
        id
      );
      forgetDraft();
      navigate("/workout");
    } catch (err) {
      setError(err);
      setSaving(false);
    }
  }

  async function remove() {
    setSaving(true);
    try {
      await api.deleteRoutine(id);
      forgetDraft();
      navigate("/workout");
    } catch (err) {
      setError(err);
      setSaving(false);
    }
  }

  return (
    <Page className="!max-w-3xl">
      <Link to="/workout" className={`${buttonClass("secondary")} mb-6`}>
        <svg viewBox="0 0 12 12" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
          <path d="M7.5 2 3.5 6l4 4" />
        </svg>
        Back to workouts
      </Link>
      <PageTitle note="Leave a weight or reps empty to use whatever you did last time.">
        {id ? "Edit routine" : "New routine"}
      </PageTitle>

      {!routine ? (
        failed ? (
          <Problem error={failed} onRetry={() => setAttempt(attempt + 1)} />
        ) : (
          <Loading />
        )
      ) : (
        <>
          <Field
            label="Name"
            placeholder="Push, Legs, Monday"
            value={routine.name}
            maxLength={100}
            onChange={(e) => {
              // Read now: by the time update() runs, the event is over.
              const name = e.target.value;
              update(() => ({ name }));
            }}
            className="max-w-sm"
          />

          <ol className="mt-10 space-y-11">
            {routine.exercises.map((exercise, index) => (
              <PlannedExercise
                key={exercise.key}
                exercise={exercise}
                unit={units.unit}
                isFirst={index === 0}
                isLast={index === routine.exercises.length - 1}
                onChange={(change) => editExercise(exercise.key, change)}
                onMove={(by) => move(index, by)}
                onRemove={() =>
                  update((r) => ({ exercises: r.exercises.filter((e) => e.key !== exercise.key) }))
                }
              />
            ))}
          </ol>

          <Button variant="secondary" size="lg" className="mt-10" onClick={() => setPicking(true)}>
            Add exercise
          </Button>

          <div className="sticky bottom-0 -mx-5 mt-10 border-t border-rule bg-ground px-5 py-4 sm:mx-0 sm:px-0">
            {error && <Problem error={error} className="pb-3" />}
            <Button size="lg" onClick={save} loading={saving && !deleting} disabled={saving} className="w-full sm:w-auto">
              Save routine
            </Button>
          </div>

          {id && (
            <div className="mt-4 text-sm">
              {deleting ? (
                <div className="flex flex-wrap items-center gap-3">
                  <span>Delete this routine? Workouts you did with it stay.</span>
                  <Button variant="danger" size="sm" onClick={remove} loading={saving}>
                    Delete routine
                  </Button>
                  <Button variant="quiet" size="sm" onClick={() => setDeleting(false)} disabled={saving}>
                    Keep it
                  </Button>
                </div>
              ) : (
                <TextButton onClick={() => setDeleting(true)}>Delete routine</TextButton>
              )}
            </div>
          )}
        </>
      )}

      {picking && <ExercisePicker onPick={add} onClose={() => setPicking(false)} />}
    </Page>
  );
}

const COLUMNS = "grid grid-cols-[1.25rem_1.3fr_1fr_3.25rem_2.25rem] items-center gap-2 sm:gap-3";

function PlannedExercise({ exercise, unit, isFirst, isLast, onChange, onMove, onRemove }) {
  const { sets, exercise_name: name } = exercise;
  const editSet = (key, change) =>
    onChange((e) => ({ sets: e.sets.map((s) => (s.key === key ? { ...s, ...change } : s)) }));
  const box = `${fieldClass} tnum px-2.5 sm:px-3`;

  return (
    <li>
      <h2 className="text-xl">{name}</h2>
      <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-rule pb-3 text-sm">
        <RestSelect
          seconds={exercise.rest_seconds}
          exerciseName={name}
          onChange={(rest_seconds) => onChange(() => ({ rest_seconds }))}
        />
        <span className="ml-auto flex gap-4">
          <TextButton onClick={() => onMove(-1)} disabled={isFirst} aria-label={`Move ${name} up`}>
            Up
          </TextButton>
          <TextButton onClick={() => onMove(1)} disabled={isLast} aria-label={`Move ${name} down`}>
            Down
          </TextButton>
          <TextButton onClick={onRemove} aria-label={`Remove ${name}`}>
            Remove
          </TextButton>
        </span>
      </div>

      <div className={`${COLUMNS} pb-1.5 pt-3 text-[0.8125rem] text-muted`} aria-hidden="true">
        <span />
        <span>
          {exercise.is_assisted ? "Help" : "Weight"}, {unit}
        </span>
        <span>Reps</span>
        <span className="text-center">Warm</span>
        <span />
      </div>
      <ol className="space-y-2">
        {sets.map((set, index) => {
          const about = `${name}, set ${index + 1}`;
          return (
            <li key={set.key} className={COLUMNS}>
              <span className="tnum text-sm text-muted">{index + 1}</span>
              <LoadInput
                kg={set.load_kg}
                onChange={(load_kg) => editSet(set.key, { load_kg })}
                placeholder="Last time"
                aria-label={`${exercise.is_assisted ? "Help" : "Weight"} in ${unit}. ${about}`}
                className={box}
              />
              <RepsInput
                reps={set.reps}
                onChange={(reps) => editSet(set.key, { reps })}
                placeholder="Last"
                aria-label={`Reps. ${about}`}
                className={box}
              />
              <label className="flex h-11 cursor-pointer items-center justify-center">
                <input
                  type="checkbox"
                  className="h-5 w-5 accent-ink"
                  aria-label={`Warm-up. ${about}`}
                  checked={set.is_warmup}
                  onChange={(e) => editSet(set.key, { is_warmup: e.target.checked })}
                />
              </label>
              <button
                type="button"
                onClick={() => onChange((e) => ({ sets: e.sets.filter((s) => s.key !== set.key) }))}
                disabled={sets.length === 1}
                aria-label={`Remove ${about}`}
                className="flex h-11 items-center justify-center rounded-lg text-muted transition-colors hover:text-ink disabled:opacity-25"
              >
                <svg viewBox="0 0 12 12" className="h-3 w-3" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                  <path d="m2 2 8 8M10 2l-8 8" />
                </svg>
              </button>
            </li>
          );
        })}
      </ol>
      <Button
        variant="secondary"
        className="mt-3"
        onClick={() =>
          onChange((e) => {
            const { load_kg, reps } = e.sets.at(-1);
            return { sets: [...e.sets, withKey({ load_kg, reps, is_warmup: false })] };
          })
        }
      >
        Add set
      </Button>
    </li>
  );
}
