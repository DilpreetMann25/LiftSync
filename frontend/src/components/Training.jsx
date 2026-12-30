/** What was lifted: every set as a number, the way it is written on a board. */

import { useState } from "react";
import { Link } from "react-router";
import { api } from "../lib/api";
import { plural } from "../lib/format";
import { topSetId } from "../lib/training";
import { Button, Problem, Section, TextButton } from "./ui";

/** "Push, 62 minutes, 18 sets, 4,455 kg" */
export function workoutSummary(workout, units) {
  const sets = workout.exercises.flatMap((e) => e.sets).filter((s) => !s.is_warmup).length;
  return [
    workout.title,
    workout.duration_minutes > 0 && plural(workout.duration_minutes, "minute"),
    plural(sets, "working set"),
    workout.total_volume_kg > 0 && units.volume(workout.total_volume_kg),
  ]
    .filter(Boolean)
    .join(", ");
}

export default function Training({ workout, heading, units, onDeleted }) {
  const hasWarmups = workout.exercises.some((e) => e.sets.some((s) => s.is_warmup));

  return (
    <Section title={heading} aside={workoutSummary(workout, units)}>
      <ol>
        {workout.exercises.map((exercise) => (
          <Exercise key={exercise.id} exercise={exercise} units={units} />
        ))}
      </ol>
      {workout.notes && <p className="mt-6 max-w-prose text-muted">{workout.notes}</p>}
      <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-muted">
        <span>
          {`Bold is the best set.${hasWarmups ? " Grey is a warm-up." : ""}`}
          {workout.source === "hevy" && " Synced from Hevy."}
        </span>
        {/* Deleting a Hevy workout here would only bring it back on the next
            sync. Those are deleted in Hevy. */}
        {workout.source === "manual" && onDeleted && (
          <DeleteWorkout id={workout.id} onDeleted={onDeleted} />
        )}
      </div>
    </Section>
  );
}

function Exercise({ exercise, units }) {
  const top = topSetId(exercise.sets);
  return (
    <li className="pt-6">
      <div className="flex items-baseline justify-between gap-4">
        <h3 className="text-[1.0625rem]">
          <Link
            to={`/progress?exercise=${exercise.exercise_id}`}
            className="decoration-edge underline-offset-4 hover:underline"
          >
            {exercise.exercise_name}
          </Link>
        </h3>
        {exercise.is_best && <span className="shrink-0 text-sm text-work">New best</span>}
      </div>
      <ul className="mt-2.5 flex flex-wrap gap-x-7 gap-y-3">
        {exercise.sets.map((set) => (
          <SetFigure key={set.id} set={set} isTop={set.id === top} units={units} />
        ))}
      </ul>
    </li>
  );
}

function SetFigure({ set, isTop, units }) {
  // Three kinds of set, and only the first has a weight on the bar.
  const load =
    set.weight_kg > 0
      ? units.figure(set.weight_kg)
      : set.assistance_kg > 0
        ? `−${units.figure(set.assistance_kg)}`
        : "BW";
  const spoken =
    set.weight_kg > 0
      ? units.weight(set.weight_kg)
      : set.assistance_kg > 0
        ? `${units.weight(set.assistance_kg)} of help`
        : "bodyweight";

  return (
    <li className={set.is_warmup ? "text-muted" : ""}>
      <span className="sr-only">
        {`${spoken} for ${set.reps}${set.is_warmup ? ", warm-up" : isTop ? ", best set" : ""}`}
      </span>
      <span aria-hidden="true">
        <span className={`figure block text-[2rem] ${isTop ? "!font-bold" : ""}`}>{load}</span>
        <span className="tnum mt-1.5 block text-sm">×{set.reps}</span>
      </span>
    </li>
  );
}

function DeleteWorkout({ id, onDeleted }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  if (!asking) return <TextButton onClick={() => setAsking(true)}>Delete workout</TextButton>;

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await api.deleteWorkout(id);
      onDeleted();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  return (
    <span className="flex flex-wrap items-center gap-2">
      <span className="text-ink">Delete this for good?</span>
      <Button variant="danger" size="sm" onClick={remove} loading={busy}>
        Delete workout
      </Button>
      <Button variant="quiet" size="sm" onClick={() => setAsking(false)} disabled={busy}>
        Keep it
      </Button>
      {error && <Problem error={error} className="" />}
    </span>
  );
}
