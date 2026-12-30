/**
 * The workout, while it is happening.
 *
 * One set fills the screen: the numbers, big enough to read off the floor,
 * and one button. Done ticks it off, starts the rest and brings up the next
 * set. Everything else, the plan, swapping exercises, finishing, stays out
 * of the way underneath or to the side.
 *
 * What the buttons mean is decided in lib/session.js. This file draws it.
 */

import { useEffect, useRef, useState } from "react";
import { Navigate, useNavigate } from "react-router";
import ExercisePicker from "../components/ExercisePicker";
import LoadInput, { RepsInput } from "../components/LoadInput";
import RestSelect from "../components/RestSelect";
import { Page } from "../components/Shell";
import { Button, Dialog, Field, Problem, Section, TextButton } from "../components/ui";
import { useLiveWorkout } from "../context/LiveWorkout";
import { useUnits } from "../context/useUnits";
import { api } from "../lib/api";
import { chime, prepare } from "../lib/chime";
import { clock } from "../lib/clock";
import { addDays, relativeDay, todayISO } from "../lib/dates";
import { plural } from "../lib/format";
import * as rules from "../lib/session";
import { useNow } from "../lib/useNow";
import { useWakeLock } from "../lib/useWakeLock";

export default function Live() {
  const { session, change } = useLiveWorkout();
  const [picking, setPicking] = useState(false);
  const [finishing, setFinishing] = useState(false);
  useWakeLock();

  if (!session) return <Navigate to="/workout" replace />;

  const current = session.at && rules.locate(session, session.at);
  const isEmpty = session.exercises.length === 0;

  async function add(exercise) {
    setPicking(false);
    // No signal, no history: the exercise is added with empty sets instead.
    const [last] = await api.lastTime([exercise.id]).catch(() => []);
    change(rules.addExercise, exercise, last);
  }

  function goTo(setKey) {
    change(rules.goToSet, setKey);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  return (
    <>
      <Page className="flex-1 !pt-3 sm:!pt-8">
        <Header session={session} onFinish={() => setFinishing(true)} allDone={!current && !isEmpty} />

        <div className="grid gap-x-20 gap-y-14 lg:grid-cols-2">
          <div>
            {current ? (
              // key: a new set starts with fresh boxes and no old error.
              <CurrentSet key={session.at} session={session} current={current} />
            ) : (
              <div className="py-6">
                <p className="voice mb-6">
                  {isEmpty ? "Nothing here yet. What's first?" : "That's every set. Nice work."}
                </p>
                {isEmpty ? (
                  <Button size="lg" onClick={() => setPicking(true)}>
                    Add an exercise
                  </Button>
                ) : (
                  <Button size="lg" onClick={() => setFinishing(true)}>
                    Finish workout
                  </Button>
                )}
              </div>
            )}
          </div>

          {!isEmpty && (
            <Section title="The whole workout" aside={plural(session.exercises.length, "exercise")}>
              <ol>
                {session.exercises.map((exercise, index) => (
                  <PlannedExercise
                    key={exercise.key}
                    exercise={exercise}
                    at={session.at}
                    isFirst={index === 0}
                    isLast={index === session.exercises.length - 1}
                    onGoTo={goTo}
                  />
                ))}
              </ol>
              <Button variant="secondary" className="mt-8" onClick={() => setPicking(true)}>
                Add exercise
              </Button>
            </Section>
          )}
        </div>
      </Page>

      {session.rest && <Rest key={session.rest.from} rest={session.rest} />}
      {picking && <ExercisePicker onPick={add} onClose={() => setPicking(false)} />}
      {finishing && <Finish session={session} onClose={() => setFinishing(false)} />}
    </>
  );
}

function Header({ session, onFinish, allDone }) {
  const now = useNow();
  return (
    <div className="mb-5 flex items-center justify-between gap-4 sm:mb-9">
      <div className="flex min-w-0 items-baseline gap-4">
        <h1 className="display truncate py-1 text-[1.75rem] sm:text-[2.5rem]">{session.title || "Workout"}</h1>
        <span className="tnum text-muted" role="timer" aria-label="Time so far">
          {clock((now - session.startedAt) / 1000)}
        </span>
      </div>
      {/* While "Finish workout" is the big button below, two would compete. */}
      {!allDone && (
        <Button variant="secondary" onClick={onFinish}>
          Finish
        </Button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------
// The set being done now
// ---------------------------------------------------------------
function CurrentSet({ session, current }) {
  const { change } = useLiveWorkout();
  const units = useUnits();
  const [problem, setProblem] = useState(null);
  const { exercise, set, index } = current;

  const isDone = set.doneAt !== null;
  const next = rules.nextSet(session, set.key);
  const last = rules.lastTimeFor(exercise.last, exercise.sets, index);
  const edit = (values) => {
    setProblem(null);
    change(rules.editSet, set.key, values);
  };

  function done(event) {
    event.preventDefault();
    const missing = rules.missingFrom(current);
    if (missing) return setProblem(missing);
    prepare(); // the tap that allows the chime later
    navigator.vibrate?.(20);
    change(rules.completeSet, set.key, Date.now());
  }

  const digits = set.load === null ? 0 : units.figure(set.load).length;
  const big = `figure min-w-0 !rounded-none border-b border-edge bg-transparent pb-1 text-center outline-none transition-colors placeholder-edge focus:border-ink ${bigSize(digits)}`;

  return (
    <form onSubmit={done}>
      <h2 className="text-2xl leading-tight">{exercise.name}</h2>
      <div className="mt-2 flex items-center gap-4 text-muted">
        <span>{rules.position(current)}</span>
        <Dashes sets={exercise.sets} at={set.key} />
      </div>

      {/* Two rows, so each pair of buttons sits under the number it changes
          however wide that number gets. */}
      <div className="mt-4 grid grid-cols-[auto_auto_1fr] items-baseline gap-x-2 gap-y-5 sm:gap-x-5">
        <div className="flex items-baseline gap-2">
          <LoadInput
            fit
            kg={set.load}
            onChange={(load) => edit({ load })}
            placeholder="–"
            aria-label={`${exercise.assisted ? "Help from the machine" : "Weight"} in ${units.unit}`}
            className={big}
          />
          <span className="text-lg text-muted">
            {units.unit}
            {exercise.assisted && " help"}
          </span>
        </div>
        <span className="figure text-[2rem] text-muted sm:text-[2.5rem]" aria-hidden="true">
          ×
        </span>
        <div>
          <RepsInput
            fit
            reps={set.reps}
            onChange={(reps) => edit({ reps })}
            placeholder="–"
            aria-label="Reps"
            className={big}
          />
        </div>

        <Stepper
          label={exercise.assisted ? "help" : "weight"}
          onStep={(direction) => edit({ load: units.nudge(set.load, direction) })}
        />
        <span />
        <Stepper
          label="reps"
          onStep={(direction) => edit({ reps: Math.min(100, Math.max(1, (set.reps ?? 0) + direction)) })}
        />
      </div>

      <p className="tnum mt-5 min-h-6 text-muted">
        {last
          ? `Last time, ${relativeDay(exercise.last.performed_on)}: ${describe(last.load_kg, last.reps, exercise, units)}`
          : "First time logging this one."}
      </p>

      {problem && <Problem error={problem} className="pt-2" />}

      {isDone ? (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {next && (
            <Button size="lg" onClick={() => change(rules.goToSet, next)}>
              Back to the next set
            </Button>
          )}
          <Button size="lg" variant="secondary" onClick={() => change(rules.reopenSet, set.key)}>
            Not done yet
          </Button>
          <p className="basis-full text-sm text-muted">This set is done. Changes to it are kept.</p>
        </div>
      ) : (
        <Button type="submit" className="mt-4 !h-16 w-full !rounded-2xl !text-lg">
          Done
        </Button>
      )}

      <div className="mt-4 flex flex-wrap justify-between gap-x-6 gap-y-2 text-sm">
        <span className="text-muted">{next ? `Next: ${describeNext(session, next, exercise, units)}` : "Last set."}</span>
        <span className="flex gap-5">
          <TextButton onClick={() => edit({ warmup: !set.warmup })}>
            {set.warmup ? "Count this set" : "Make it a warm-up"}
          </TextButton>
          <TextButton onClick={() => change(rules.removeSet, set.key)}>Remove set</TextButton>
        </span>
      </div>
    </form>
  );
}

/** As large as fits beside the reps on a phone: 102.5 is wider than 90. */
function bigSize(digits) {
  if (digits > 4) return "text-[3.625rem] max-[350px]:text-[2.75rem] sm:text-[7rem]";
  if (digits > 3) return "text-[4.5rem] max-[350px]:text-[3.375rem] sm:text-[7rem]";
  return "text-[5.5rem] max-[350px]:text-[4rem] sm:text-[7rem]";
}

function describe(load, reps, exercise, units) {
  const count = reps ? ` × ${reps}` : "";
  if (load === null || (load === 0 && !rules.needsWeight(exercise))) {
    return reps ? plural(reps, "rep") : "your call";
  }
  return `${units.weight(load)}${exercise.assisted ? " help" : ""}${count}`;
}

function describeNext(session, key, from, units) {
  const { exercise, set } = rules.locate(session, key);
  const numbers = describe(set.load, set.reps, exercise, units);
  return exercise.key === from.key ? numbers : `${exercise.name}, ${numbers}`;
}

/** One dash per set: blue for done, white for now, dim for later. */
function Dashes({ sets, at }) {
  return (
    <span className="flex gap-1.5" aria-hidden="true">
      {sets.map((s) => (
        <span
          key={s.key}
          className={`h-1 rounded-full ${s.warmup ? "w-2.5" : "w-5"} ${
            s.key === at ? "bg-ink" : s.doneAt !== null ? "bg-work" : "bg-edge"
          }`}
        />
      ))}
    </span>
  );
}

function Stepper({ label, onStep }) {
  const button =
    "flex h-14 w-14 items-center justify-center rounded-full border border-edge transition-colors max-[350px]:h-11 max-[350px]:w-11 hover:border-muted active:bg-lifted";
  return (
    <div className="flex items-center gap-2">
      <button type="button" className={button} onClick={() => onStep(-1)} aria-label={`Less ${label}`}>
        <svg viewBox="0 0 16 16" className="h-4 w-4" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
          <path d="M2.5 8h11" />
        </svg>
      </button>
      <button type="button" className={button} onClick={() => onStep(1)} aria-label={`More ${label}`}>
        <svg viewBox="0 0 16 16" className="h-4 w-4" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
          <path d="M2.5 8h11M8 2.5v11" />
        </svg>
      </button>
    </div>
  );
}

// ---------------------------------------------------------------
// Resting
// ---------------------------------------------------------------
const REST_TICKS = 40;

function Rest({ rest }) {
  const { change } = useLiveWorkout();
  const now = useNow();
  const left = Math.max(0, rest.until - now);
  const isOver = left === 0;

  // Only when it runs out while someone is here. Coming back to a rest that
  // ended ten minutes ago should not set anything off.
  const wasRunning = useRef(!isOver);
  useEffect(() => {
    if (!isOver || !wasRunning.current) return;
    wasRunning.current = false;
    navigator.vibrate?.([200, 100, 200]);
    chime();
  }, [isOver]);

  const lit = Math.ceil((left / (rest.until - rest.from)) * REST_TICKS);

  return (
    <div className="sticky bottom-0 z-20 border-t border-rule bg-raised">
      <div className="mx-auto flex max-w-[78rem] items-center gap-4 px-5 py-3 sm:gap-6 sm:px-10">
        <div className="shrink-0" role="timer" aria-label="Rest left">
          {isOver ? (
            <span className="text-lg">Rest is over</span>
          ) : (
            <>
              <span className="mr-2.5 text-sm text-muted">Rest</span>
              {/* Rounded up, so it starts on the full time and reaches 0:00
                  exactly when it ends. */}
              <span className="figure text-[2rem]">{clock(Math.ceil(left / 1000))}</span>
            </>
          )}
        </div>
        <div className="hidden h-5 flex-1 justify-between sm:flex" aria-hidden="true">
          {Array.from({ length: REST_TICKS }, (_, i) => (
            <span key={i} className={`w-0.5 ${i < lit ? "bg-work" : "bg-edge"}`} />
          ))}
        </div>
        <div className="ml-auto flex gap-1.5">
          {!isOver && (
            <>
              <Button variant="quiet" className="!px-2.5" onClick={() => change(rules.changeRest, -15, Date.now())} aria-label="15 seconds less">
                −15
              </Button>
              <Button variant="quiet" className="!px-2.5" onClick={() => change(rules.changeRest, 15, Date.now())} aria-label="15 seconds more">
                +15
              </Button>
            </>
          )}
          <Button variant="secondary" onClick={() => change(rules.skipRest)}>
            {isOver ? "OK" : "Skip"}
          </Button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------
// Everything else in the workout
// ---------------------------------------------------------------
function PlannedExercise({ exercise, at, isFirst, isLast, onGoTo }) {
  const { change } = useLiveWorkout();
  const units = useUnits();
  const [open, setOpen] = useState(false);
  const { key, name, sets } = exercise;

  return (
    <li className="pt-6">
      <div className="flex items-baseline justify-between gap-4">
        <h3 className="text-[1.0625rem]">{name}</h3>
        <TextButton onClick={() => setOpen(!open)} aria-expanded={open} aria-label={`Change ${name}`} className="text-sm">
          {open ? "Close" : "Change"}
        </TextButton>
      </div>

      {open && (
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-3 text-sm">
          <RestSelect
            seconds={exercise.rest}
            exerciseName={name}
            onChange={(seconds) => change(rules.setRestTime, key, seconds)}
          />
          <TextButton onClick={() => change(rules.moveExercise, key, -1)} disabled={isFirst}>
            Move up
          </TextButton>
          <TextButton onClick={() => change(rules.moveExercise, key, 1)} disabled={isLast}>
            Move down
          </TextButton>
          <TextButton onClick={() => change(rules.removeExercise, key)}>Remove</TextButton>
        </div>
      )}

      <ul className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-3">
        {sets.map((set, index) => (
          <li key={set.key}>
            <SetButton set={set} index={index} exercise={exercise} isCurrent={set.key === at} units={units} onGoTo={onGoTo} />
          </li>
        ))}
        <li>
          <button
            type="button"
            onClick={() => change(rules.addSet, key)}
            aria-label={`Add a set of ${name}`}
            className="flex h-11 w-11 items-center justify-center rounded-full border border-dashed border-edge text-muted transition-colors hover:border-muted hover:text-ink"
          >
            <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <path d="M2.5 8h11M8 2.5v11" />
            </svg>
          </button>
        </li>
      </ul>
    </li>
  );
}

function SetButton({ set, index, exercise, isCurrent, units, onGoTo }) {
  const isDone = set.doneAt !== null;
  const load =
    set.load === null || (set.load === 0 && !rules.needsWeight(exercise))
      ? rules.needsWeight(exercise)
        ? "–"
        : "BW"
      : `${exercise.assisted ? "−" : ""}${units.figure(set.load)}`;

  return (
    <button
      type="button"
      onClick={() => onGoTo(set.key)}
      aria-current={isCurrent ? "step" : undefined}
      aria-label={`Set ${index + 1}, ${describe(set.load, set.reps, exercise, units)}${set.warmup ? ", warm-up" : ""}${isDone ? ", done" : ""}`}
      className={`block min-w-11 rounded-md px-1 pb-1 pt-1.5 text-left transition-colors hover:bg-raised ${
        isDone || isCurrent ? "text-ink" : "text-muted"
      }`}
    >
      <span className={`figure block text-[1.75rem] ${isDone && !set.warmup ? "!font-bold" : ""}`}>{load}</span>
      <span className="tnum mt-1 block text-sm">×{set.reps ?? "–"}</span>
      <span
        className={`mt-1.5 block h-0.5 rounded-full ${isCurrent ? "bg-ink" : isDone ? "bg-work" : "bg-rule"}`}
      />
    </button>
  );
}

// ---------------------------------------------------------------
// Finishing
// ---------------------------------------------------------------
function Finish({ session, onClose }) {
  const navigate = useNavigate();
  const { change, clear } = useLiveWorkout();
  const units = useUnits();
  const [notes, setNotes] = useState("");
  const [updateRoutine, setUpdateRoutine] = useState(true);
  const [discarding, setDiscarding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const { sets, volume, left } = rules.totals(session);
  const nothingDone = !session.exercises.some((e) => e.sets.some((s) => s.doneAt !== null));
  const changed = rules.differsFromPlan(session);

  function leave(to) {
    navigate(to);
    clear();
  }

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    const now = Date.now();
    // The day it started, in the lifter's own time zone. A session that runs
    // past midnight belongs to the evening it began.
    const daysAgo = Math.round(
      (new Date(now).setHours(0, 0, 0, 0) - new Date(session.startedAt).setHours(0, 0, 0, 0)) / 86_400_000
    );
    const performedOn = addDays(todayISO(), -daysAgo);
    try {
      await api.createWorkout(rules.workoutFrom(session, { performedOn, notes, now }));
    } catch (err) {
      setError(err);
      setSaving(false);
      return;
    }
    if (changed && updateRoutine) {
      // The training is saved by now, which is what matters. If only this
      // part fails, the plan just stays as it was.
      const { name } = JSON.parse(session.planned);
      await api.saveRoutine(rules.routineFrom(session, name), session.routineId).catch(() => {});
    }
    leave(daysAgo ? `/?day=${performedOn}` : "/");
  }

  return (
    <Dialog title={nothingDone ? "End this workout?" : "Finish workout"} onClose={onClose}>
      {nothingDone ? (
        <>
          <p className="mb-6 text-muted">No sets are marked done, so there is nothing to save.</p>
          <div className="flex flex-wrap gap-3">
            <Button size="lg" onClick={onClose}>
              Keep going
            </Button>
            <Button size="lg" variant="danger" onClick={() => leave("/workout")}>
              Throw it away
            </Button>
          </div>
        </>
      ) : (
        <form onSubmit={save} className="space-y-5">
          <p className="tnum text-lg">
            {[
              clock((rules.endTime(session, Date.now()) - session.startedAt) / 1000),
              plural(sets, "working set"),
              volume > 0 && units.volume(volume),
            ]
              .filter(Boolean)
              .join(", ")}
          </p>
          {left > 0 && (
            <p className="text-muted">
              {`${plural(left, "set")} you didn't mark done won't be saved.`}
            </p>
          )}
          <Field
            label="Name"
            value={session.title}
            onChange={(e) => change(rules.rename, e.target.value)}
            placeholder="Workout"
            maxLength={100}
          />
          <Field label="Notes, optional" value={notes} onChange={(e) => setNotes(e.target.value)} />
          {changed && (
            <label className="flex cursor-pointer items-start gap-3">
              <input
                type="checkbox"
                checked={updateRoutine}
                onChange={(e) => setUpdateRoutine(e.target.checked)}
                className="mt-0.5 h-5 w-5 shrink-0 accent-ink"
              />
              <span>
                Save today's changes to the routine
                <span className="block text-sm text-muted">Next time starts from what you did today.</span>
              </span>
            </label>
          )}
          {error && (
            <div role="alert" className="text-sm">
              <p className="text-alert">{error.message}</p>
              <p className="mt-1 text-muted">Nothing is lost. The workout stays on this device until it saves.</p>
            </div>
          )}
          <Button type="submit" size="lg" className="w-full" loading={saving}>
            {error ? "Try again" : "Save workout"}
          </Button>
          <div className="flex justify-between gap-4 text-sm">
            <TextButton onClick={onClose}>Keep going</TextButton>
            {discarding ? (
              <TextButton className="!text-alert" onClick={() => leave("/workout")}>
                Yes, throw it all away
              </TextButton>
            ) : (
              <TextButton onClick={() => setDiscarding(true)}>Throw it away</TextButton>
            )}
          </div>
        </form>
      )}
    </Dialog>
  );
}
