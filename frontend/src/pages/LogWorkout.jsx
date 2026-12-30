/**
 * Log a workout by hand, for the days Hevy didn't see.
 *
 * Built to be used standing up, one-handed, between sets. So a new set
 * copies the one above it, every target is thumb-sized, and nothing typed
 * here is ever lost: it is saved on this device after every change, until
 * the workout is saved or thrown away.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { Page } from "../components/Shell";
import { Button, Field, PageTitle, Problem, Select, TextButton, fieldClass } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useUnits } from "../context/useUnits";
import { api } from "../lib/api";
import { isISODate, todayISO } from "../lib/dates";
import { plural, whole } from "../lib/format";
import { KG_PER_LB } from "../lib/units";
import { useApi } from "../lib/useApi";

/** Straight sets are the common case, so repeating one takes no typing. */
const nextSet = (previous) => ({
  weight: previous?.weight ?? "",
  exactKg: previous?.exactKg ?? null,
  reps: previous?.reps ?? "",
  rpe: "",
  warmup: false,
});

const emptyDraft = (date = todayISO()) => ({ date, notes: "", unit: null, blocks: [] });

function loadDraft(key, date) {
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    return saved?.blocks?.length || saved?.notes ? saved : emptyDraft(date);
  } catch {
    return emptyDraft(date); // unreadable or blocked storage: just start fresh
  }
}

/** Our word for it, and Hevy's. A blank weight is normal on these. */
const NO_WEIGHT_NEEDED = ["bodyweight", "none"];

/** What stops this set being saved, in words, or null if nothing does. */
function problemWith(set, needsWeight) {
  // Untouched rows are skipped, not complained about.
  if (set.weight === "" && set.reps === "") return null;
  if (set.weight === "" && needsWeight) return "needs a weight. Use 0 for bodyweight.";
  if (!(Number(set.reps) > 0)) return "needs reps.";
  return null;
}

export default function LogWorkout() {
  const { user } = useAuth();
  const units = useUnits();
  const navigate = useNavigate();
  const exercises = useApi(() => api.exercises(), []);

  // Arriving from a past day on Today starts on that day. A workout already
  // half typed keeps its own.
  const [params] = useSearchParams();
  const asked = params.get("day");
  const startDay = isISODate(asked) && asked < todayISO() ? asked : undefined;

  const draftKey = `liftsync_draft_${user.id}`;
  const [draft, setDraft] = useState(() => {
    const loaded = loadDraft(draftKey, startDay);
    return { ...loaded, unit: loaded.unit ?? units.unit };
  });
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const saved = useRef(false);

  useEffect(() => {
    if (saved.current) return;
    try {
      localStorage.setItem(draftKey, JSON.stringify(draft));
    } catch {
      // Storage full or blocked. The form still works, it just isn't kept.
    }
  }, [draft, draftKey]);

  // Switching kg/lb has to convert what is already typed, or 60 kg quietly
  // becomes 60 lb. The exact value is kept beside the rounded one on screen:
  // without it, 135 lb switched to kg and back came out as 134.9.
  useEffect(() => {
    if (draft.unit === units.unit) return;
    const fromDraftUnit = (value) => (draft.unit === "lb" ? value * KG_PER_LB : value);
    setDraft((d) => ({
      ...d,
      unit: units.unit,
      blocks: d.blocks.map((block) => ({
        ...block,
        sets: block.sets.map((set) => {
          if (set.weight === "") return set;
          const exactKg = set.exactKg ?? fromDraftUnit(Number(set.weight));
          return { ...set, exactKg, weight: units.figure(exactKg) };
        }),
      })),
    }));
  }, [draft.unit, units]);

  // Every change goes through these two, and both build new objects. React
  // compares references to decide what to redraw, so editing one in place
  // would change the data without the screen ever noticing.
  const editBlock = (key, change) =>
    setDraft((d) => ({ ...d, blocks: d.blocks.map((b) => (b.key === key ? change(b) : b)) }));
  const editSet = (key, index, changes) =>
    editBlock(key, (block) => ({
      ...block,
      sets: block.sets.map((set, i) => (i === index ? { ...set, ...changes } : set)),
    }));

  function addExercise(id) {
    const exercise = exercises.data?.find((e) => String(e.id) === id);
    if (!exercise) return;
    const { name, equipment } = exercise;
    setDraft((d) => ({
      ...d,
      blocks: [
        ...d.blocks,
        // Not crypto.randomUUID(): browsers only allow that over HTTPS, so
        // it breaks when testing from a phone on the local network.
        { key: `${id}-${Date.now()}`, exercise: { id: exercise.id, name, equipment }, sets: [nextSet()] },
      ],
    }));
  }

  const totals = useMemo(() => {
    const working = draft.blocks
      .flatMap((block) => block.sets)
      .filter((set) => !set.warmup && Number(set.reps) > 0);
    return {
      sets: working.length,
      volume: working.reduce((sum, set) => sum + (Number(set.weight) || 0) * Number(set.reps), 0),
    };
  }, [draft.blocks]);

  async function save() {
    setError(null);

    for (const { exercise, sets } of draft.blocks) {
      const needsWeight = !NO_WEIGHT_NEEDED.includes(exercise.equipment);
      const problems = sets.map((set) => problemWith(set, needsWeight));
      const index = problems.findIndex(Boolean);
      if (index >= 0) {
        setError(`Set ${index + 1} of ${exercise.name} ${problems[index]}`);
        return;
      }
    }

    const payload = {
      performed_on: draft.date,
      notes: draft.notes.trim() || null,
      exercises: draft.blocks
        .map(({ exercise, sets }) => ({
          exercise_id: exercise.id,
          sets: sets
            .filter((set) => Number(set.reps) > 0)
            .map((set) => ({
              weight_kg: set.exactKg ?? units.toKg(set.weight || 0),
              reps: Number(set.reps),
              rpe: set.rpe === "" ? null : Number(set.rpe),
              is_warmup: set.warmup,
            })),
        }))
        .filter((block) => block.sets.length > 0),
    };

    if (!payload.exercises.length) {
      setError("Fill in at least one set first.");
      return;
    }

    setSaving(true);
    try {
      await api.createWorkout(payload);
      saved.current = true; // stops the effect above writing the draft back
      localStorage.removeItem(draftKey);
      navigate(draft.date === todayISO() ? "/" : `/?day=${draft.date}`);
    } catch (err) {
      setError(err);
      setSaving(false);
    }
  }

  const hasBlocks = draft.blocks.length > 0;

  return (
    <Page className="!max-w-3xl">
      <PageTitle
        note={
          <>
            Food and bodyweight are logged on <NoteLink to="/">Today</NoteLink>. If you train with Hevy,{" "}
            <NoteLink to="/hevy">sync it</NoteLink> and your workouts arrive by themselves.
          </>
        }
      >
        Log a workout
      </PageTitle>

      <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
        <Field
          label="Day"
          type="date"
          value={draft.date}
          max={todayISO()}
          onChange={(e) => e.target.value && setDraft({ ...draft, date: e.target.value })}
        />
        <Field
          label="Notes"
          value={draft.notes}
          onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
        />
      </div>

      <div className="mt-10 space-y-10">
        {draft.blocks.map((block) => (
          <Block
            key={block.key}
            block={block}
            unit={units.unit}
            onSet={(index, changes) => editSet(block.key, index, changes)}
            onAddSet={() =>
              editBlock(block.key, (b) => ({ ...b, sets: [...b.sets, nextSet(b.sets.at(-1))] }))
            }
            onRemoveSet={(index) =>
              editBlock(block.key, (b) => ({ ...b, sets: b.sets.filter((_, i) => i !== index) }))
            }
            onRemove={() =>
              setDraft((d) => ({ ...d, blocks: d.blocks.filter((b) => b.key !== block.key) }))
            }
          />
        ))}
      </div>

      <div className="mt-10">
        {exercises.error ? (
          <Problem error={exercises.error} onRetry={exercises.refresh} />
        ) : (
          <Select
            label={hasBlocks ? "Add another exercise" : "First exercise"}
            value=""
            onChange={(e) => addExercise(e.target.value)}
            disabled={!exercises.data}
          >
            <option value="">{exercises.data ? "Choose an exercise" : "Loading exercises"}</option>
            {exercises.data?.map((exercise) => (
              <option key={exercise.id} value={exercise.id}>
                {exercise.name}
              </option>
            ))}
          </Select>
        )}
      </div>

      {hasBlocks && (
        <div className="sticky bottom-0 -mx-5 mt-10 border-t border-rule bg-ground px-5 py-4 sm:mx-0 sm:px-0">
          {error && <Problem error={error} className="pb-3" />}
          <div className="flex items-center justify-between gap-4">
            <p className="tnum text-sm text-muted">
              {plural(totals.sets, "working set")}
              {totals.volume > 0 && `, ${whole(totals.volume)} ${units.unit}`}
            </p>
            <Button size="lg" onClick={save} loading={saving}>
              Save workout
            </Button>
          </div>
        </div>
      )}

      {hasBlocks && (
        <p className="mt-2 text-sm text-muted">
          Kept on this device until you save.{" "}
          <TextButton onClick={() => setDraft({ ...emptyDraft(), unit: units.unit })}>Start over</TextButton>
        </p>
      )}
    </Page>
  );
}

const NoteLink = (props) => (
  <Link className="text-ink underline decoration-edge underline-offset-4 hover:decoration-ink" {...props} />
);

const COLUMNS = "grid grid-cols-[1.25rem_1.3fr_1fr_1fr_2.75rem_2.25rem] items-center gap-2 sm:gap-3";

function Block({ block, unit, onSet, onAddSet, onRemoveSet, onRemove }) {
  const { exercise, sets } = block;
  return (
    <section>
      <div className="flex items-baseline justify-between gap-4 border-b border-rule pb-2.5">
        <h2 className="text-[1.0625rem]">{exercise.name}</h2>
        <TextButton onClick={onRemove} className="text-sm" aria-label={`Remove ${exercise.name}`}>
          Remove
        </TextButton>
      </div>

      {/* Headings at every width. The old phone layout hid them, leaving
          three unlabelled boxes per set. */}
      <div className={`${COLUMNS} pb-1.5 pt-3 text-[0.8125rem] text-muted`} aria-hidden="true">
        <span />
        <span>Weight, {unit}</span>
        <span>Reps</span>
        <span>RPE</span>
        <span className="text-center">Warm</span>
        <span />
      </div>

      <ol className="space-y-2">
        {sets.map((set, index) => {
          const about = `${exercise.name}, set ${index + 1}`;
          const number = `${fieldClass} tnum px-2.5 sm:px-3`;
          return (
            <li key={index} className={COLUMNS}>
              <span className="tnum text-sm text-muted">{index + 1}</span>
              <input
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                aria-label={`Weight in ${unit}. ${about}`}
                className={number}
                value={set.weight}
                // A newly typed weight replaces the remembered exact one.
                onChange={(e) => onSet(index, { weight: e.target.value, exactKg: null })}
              />
              <input
                type="number"
                inputMode="numeric"
                min="1"
                max="100"
                aria-label={`Reps. ${about}`}
                className={number}
                value={set.reps}
                onChange={(e) => onSet(index, { reps: e.target.value })}
              />
              <input
                type="number"
                inputMode="decimal"
                min="1"
                max="10"
                step="0.5"
                aria-label={`Effort out of 10, optional. ${about}`}
                className={number}
                value={set.rpe}
                onChange={(e) => onSet(index, { rpe: e.target.value })}
              />
              <label className="flex h-11 cursor-pointer items-center justify-center">
                <input
                  type="checkbox"
                  aria-label={`Warm-up. ${about}`}
                  className="h-5 w-5 accent-ink"
                  checked={set.warmup}
                  onChange={(e) => onSet(index, { warmup: e.target.checked })}
                />
              </label>
              <button
                type="button"
                onClick={() => onRemoveSet(index)}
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

      <Button variant="secondary" size="md" className="mt-3" onClick={onAddSet}>
        Add set
      </Button>
    </section>
  );
}
