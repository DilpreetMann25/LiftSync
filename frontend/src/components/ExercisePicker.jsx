/** Find an exercise, or add one that isn't there yet. */

import { useMemo, useState } from "react";
import { api } from "../lib/api";
import { capitalise, muscleLabel } from "../lib/format";
import { useApi } from "../lib/useApi";
import { Button, Dialog, Field, Loading, Problem, Select, TextButton, fieldClass } from "./ui";

export default function ExercisePicker({ onPick, onClose }) {
  const exercises = useApi(() => api.exercises(), []);
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);

  const matches = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    return (exercises.data ?? []).filter((e) => {
      const name = e.name.toLowerCase();
      return words.every((word) => name.includes(word));
    });
  }, [exercises.data, search]);

  if (creating) {
    return (
      <NewExercise
        name={search}
        onBack={() => setCreating(false)}
        onClose={onClose}
        onCreated={onPick}
      />
    );
  }

  return (
    <Dialog title="Add an exercise" onClose={onClose}>
      <input
        className={fieldClass}
        placeholder="Search exercises"
        aria-label="Search exercises"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        onKeyDown={(event) => event.key === "Enter" && matches[0] && onPick(matches[0])}
      />
      {!exercises.data ? (
        exercises.error ? (
          <Problem error={exercises.error} onRetry={exercises.refresh} />
        ) : (
          <Loading />
        )
      ) : (
        <>
          <ul className="mt-2 h-[min(22rem,45dvh)] overflow-y-auto">
            {matches.map((exercise) => (
              <li key={exercise.id}>
                <button
                  type="button"
                  onClick={() => onPick(exercise)}
                  className="flex w-full items-baseline justify-between gap-4 rounded-md px-3 py-3 text-left hover:bg-raised"
                >
                  <span>{exercise.name}</span>
                  {exercise.equipment && exercise.equipment !== "none" && (
                    <span className="shrink-0 text-sm text-muted">
                      {capitalise(exercise.equipment.replaceAll("_", " "))}
                    </span>
                  )}
                </button>
              </li>
            ))}
            {!matches.length && (
              <li className="px-3 py-3 text-muted">Nothing by that name yet.</li>
            )}
          </ul>
          <p className="mt-3 border-t border-rule pt-4 text-sm">
            <TextButton onClick={() => setCreating(true)}>
              {search.trim() ? `Create "${search.trim()}"` : "Create your own exercise"}
            </TextButton>
          </p>
        </>
      )}
    </Dialog>
  );
}

const EQUIPMENT = ["barbell", "dumbbell", "machine", "cable", "bodyweight", "other"];

function NewExercise({ name, onBack, onClose, onCreated }) {
  const muscles = useApi(() => api.muscles(), []);
  const [form, setForm] = useState({ name: name.trim(), equipment: "barbell", main: "", others: [] });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      onCreated(
        await api.createExercise({
          name: form.name,
          equipment: form.equipment,
          main_muscle: form.main,
          other_muscles: form.others.filter((m) => m !== form.main),
        })
      );
    } catch (err) {
      setError(err);
      setSaving(false);
    }
  }

  const toggle = (muscle) =>
    setForm({
      ...form,
      others: form.others.includes(muscle)
        ? form.others.filter((m) => m !== muscle)
        : [...form.others, muscle],
    });

  return (
    <Dialog title="Your own exercise" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field
          label="Name"
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          maxLength={100}
          required
        />
        <div className="grid grid-cols-2 gap-4">
          <Select
            label="Equipment"
            value={form.equipment}
            onChange={(e) => setForm({ ...form, equipment: e.target.value })}
          >
            {EQUIPMENT.map((e) => (
              <option key={e} value={e}>
                {capitalise(e)}
              </option>
            ))}
          </Select>
          <Select
            label="Main muscle"
            value={form.main}
            onChange={(e) => setForm({ ...form, main: e.target.value })}
            required
          >
            <option value="">Choose</option>
            {muscles.data?.map((m) => (
              <option key={m} value={m}>
                {muscleLabel(m)}
              </option>
            ))}
          </Select>
        </div>
        {muscles.error && <Problem error={muscles.error} onRetry={muscles.refresh} className="" />}
        <fieldset>
          <legend className="mb-2 text-sm text-muted">Also works, optional</legend>
          <div className="flex flex-wrap gap-2">
            {muscles.data
              ?.filter((m) => m !== form.main)
              .map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={form.others.includes(m)}
                  onClick={() => toggle(m)}
                  className={`h-9 rounded-full border px-3 text-sm transition-colors ${
                    form.others.includes(m) ? "border-ink text-ink" : "border-rule text-muted hover:text-ink"
                  }`}
                >
                  {muscleLabel(m)}
                </button>
              ))}
          </div>
        </fieldset>
        {error && <Problem error={error} className="" />}
        <div className="flex gap-3 pt-1">
          <Button type="submit" size="lg" className="flex-1" loading={saving} disabled={!form.main}>
            Add exercise
          </Button>
          <Button variant="secondary" size="lg" onClick={onBack}>
            Back
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
