/** The three small forms behind the Fuel panel. */

import { useMemo, useState } from "react";
import { api } from "../lib/api";
import { findFood, mealForHour } from "../lib/ask";
import { longDate } from "../lib/dates";
import { capitalise, plain, whole } from "../lib/format";
import { Button, Dialog, Field, Problem, Segmented, TextButton, fieldClass } from "./ui";

/** Shared by all three: run a save, show what went wrong, stay open if it did. */
function useSave(save) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  async function submit(event) {
    event.preventDefault(); // stop the browser reloading the page
    setSaving(true);
    setError(null);
    try {
      await save();
    } catch (err) {
      setError(err);
      setSaving(false);
    }
  }
  return { saving, error, submit };
}

export function FoodDialog({ day, today, foods, onClose, onLogged }) {
  const [meal, setMeal] = useState(mealForHour(new Date().getHours()));
  const [search, setSearch] = useState("");
  const [food, setFood] = useState(null);
  const [grams, setGrams] = useState("");
  const [creating, setCreating] = useState(false);

  const matches = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    return (foods.data ?? []).filter((f) => words.every((w) => f.name.toLowerCase().includes(w)));
  }, [foods.data, search]);

  const { saving, error, submit } = useSave(async () =>
    onLogged(
      await api.logFood({ logged_on: day, food_item_id: food.id, quantity_g: Number(grams), meal })
    )
  );

  if (creating) {
    return (
      <NewFood
        name={search}
        onClose={onClose}
        onBack={() => setCreating(false)}
        onCreated={(created) => {
          foods.refresh();
          setFood(created);
          setCreating(false);
        }}
      />
    );
  }

  return (
    <Dialog title={day === today ? "Add food" : `Add food to ${longDate(day)}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-5">
        <div className="overflow-x-auto">
          <Segmented
            label="Meal"
            value={meal}
            onChange={setMeal}
            options={["breakfast", "lunch", "snack", "dinner"].map((m) => ({
              value: m,
              label: capitalise(m),
            }))}
          />
        </div>

        {food ? (
          <>
            <div className="flex items-baseline justify-between gap-4 border-b border-rule pb-3">
              <span className="text-lg">{food.name}</span>
              <TextButton className="text-sm" onClick={() => setFood(null)}>
                Change
              </TextButton>
            </div>
            <Field
              label="Amount in grams"
              type="number"
              inputMode="decimal"
              min="1"
              max="5000"
              step="any"
              value={grams}
              onChange={(e) => setGrams(e.target.value)}
              hint={
                Number(grams) > 0
                  ? `${whole((food.calories_per_100g * grams) / 100)} kcal, ${plain((food.protein_per_100g * grams) / 100)} g of protein`
                  : `${whole(food.calories_per_100g)} kcal per 100 g`
              }
              autoFocus
              required
            />
          </>
        ) : (
          <div>
            <input
              className={fieldClass}
              placeholder="Search foods"
              aria-label="Search foods"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              // Enter picks the best match instead of submitting half a form.
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                const best = findFood(search.toLowerCase().match(/[a-z]+/g) ?? [], matches);
                if (best) setFood(best);
              }}
              autoFocus
            />
            {foods.error && <Problem error={foods.error} onRetry={foods.refresh} />}
            <ul className="mt-2 max-h-64 overflow-y-auto">
              {matches.map((f) => (
                <li key={f.id}>
                  <button
                    type="button"
                    onClick={() => setFood(f)}
                    className="flex w-full items-baseline justify-between gap-4 rounded-md px-3 py-2.5 text-left hover:bg-raised"
                  >
                    <span>{f.name}</span>
                    <span className="tnum shrink-0 text-sm text-muted">
                      {whole(f.calories_per_100g)} kcal per 100 g
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-sm text-muted">
              {!matches.length && !foods.loading && "Nothing by that name. "}
              <TextButton onClick={() => setCreating(true)}>Add your own food</TextButton>
            </p>
          </div>
        )}

        {error && <Problem error={error} className="" />}
        {food && (
          <Button type="submit" size="lg" className="w-full" loading={saving} disabled={!(Number(grams) > 0)}>
            Add to {meal}
          </Button>
        )}
      </form>
    </Dialog>
  );
}

function NewFood({ name, onClose, onBack, onCreated }) {
  const [form, setForm] = useState({
    name,
    calories_per_100g: "",
    protein_per_100g: "",
    carbs_per_100g: "",
    fat_per_100g: "",
  });
  const set = (key) => (event) => setForm({ ...form, [key]: event.target.value });

  const { saving, error, submit } = useSave(async () => {
    const { name: foodName, ...macros } = form;
    const numbers = Object.fromEntries(Object.entries(macros).map(([k, v]) => [k, Number(v) || 0]));
    onCreated(await api.createFood({ name: foodName, ...numbers }));
  });

  const number = { type: "number", inputMode: "decimal", min: "0", step: "any" };

  return (
    <Dialog title="Your own food" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Name" value={form.name} onChange={set("name")} maxLength={80} autoFocus required />
        <p className="text-sm text-muted">Copy these from the packet, per 100 g.</p>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Calories" {...number} max="900" value={form.calories_per_100g} onChange={set("calories_per_100g")} required />
          <Field label="Protein (g)" {...number} max="100" value={form.protein_per_100g} onChange={set("protein_per_100g")} />
          <Field label="Carbs (g)" {...number} max="100" value={form.carbs_per_100g} onChange={set("carbs_per_100g")} />
          <Field label="Fat (g)" {...number} max="100" value={form.fat_per_100g} onChange={set("fat_per_100g")} />
        </div>
        {error && <Problem error={error} className="" />}
        <div className="flex gap-3 pt-1">
          <Button type="submit" size="lg" className="flex-1" loading={saving}>
            Save food
          </Button>
          <Button variant="secondary" size="lg" onClick={onBack}>
            Back
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function TargetsDialog({ targets, onClose, onSaved }) {
  const [form, setForm] = useState(() =>
    Object.fromEntries(Object.entries(targets).map(([k, v]) => [k, v ?? ""]))
  );
  const set = (key) => (event) => setForm({ ...form, [key]: event.target.value });

  // An empty box means "no target", which the API spells null.
  const { saving, error, submit } = useSave(async () =>
    onSaved(
      await api.setTargets(
        Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v === "" ? null : Number(v)]))
      )
    )
  );

  const number = { type: "number", inputMode: "numeric", step: "1" };

  return (
    <Dialog title="Daily targets" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-2 gap-4">
          <Field label="Calories" {...number} min="1200" max="10000" value={form.calories} onChange={set("calories")} />
          <Field label="Protein (g)" {...number} min="1" max="1000" value={form.protein_g} onChange={set("protein_g")} />
          <Field label="Carbs (g)" {...number} min="1" max="2000" value={form.carbs_g} onChange={set("carbs_g")} />
          <Field label="Fat (g)" {...number} min="1" max="1000" value={form.fat_g} onChange={set("fat_g")} />
        </div>
        <p className="text-sm text-muted">Leave a box empty for no target.</p>
        {error && <Problem error={error} className="" />}
        <Button type="submit" size="lg" className="w-full" loading={saving}>
          Save targets
        </Button>
      </form>
    </Dialog>
  );
}

export function WeighInDialog({ day, units, latest, onClose, onSaved }) {
  const [value, setValue] = useState(latest ? units.figure(latest) : "");
  const { saving, error, submit } = useSave(async () => {
    await api.logBodyweight({ measured_on: day, weight_kg: units.toKg(value) });
    onSaved();
  });

  return (
    <Dialog title={`Bodyweight, ${longDate(day)}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field
          label={`Weight in ${units.unit}`}
          type="number"
          inputMode="decimal"
          step="0.1"
          min={Math.ceil(units.fromKg(20.5))}
          max={Math.floor(units.fromKg(399))}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onFocus={(e) => e.target.select()}
          autoFocus
          required
        />
        {error && <Problem error={error} className="" />}
        <Button type="submit" size="lg" className="w-full" loading={saving}>
          Save weight
        </Button>
      </form>
    </Dialog>
  );
}
