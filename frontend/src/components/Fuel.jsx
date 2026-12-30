/** What was eaten, against the day's targets, plus bodyweight. */

import { useMemo, useState } from "react";
import { api } from "../lib/api";
import { shortDate, weekdayDate } from "../lib/dates";
import { capitalise, foodLabel, list, signed, whole } from "../lib/format";
import { FoodDialog, TargetsDialog, WeighInDialog } from "./FuelDialogs";
import { Button, Loading, Problem, Section, TextButton } from "./ui";

const MEALS = ["breakfast", "lunch", "snack", "dinner"];

export default function Fuel({ day, today, nutrition, bodyweight, foods, units, onSelect }) {
  const [dialog, setDialog] = useState(null);
  const data = nutrition.data;
  const close = () => setDialog(null);

  if (!data) {
    return (
      <Section title="Fuel">
        {nutrition.error ? (
          <Problem error={nutrition.error} onRetry={nutrition.refresh} />
        ) : (
          <Loading />
        )}
      </Section>
    );
  }

  const { targets } = data;
  const eaten = data.calories;
  const left = targets.calories && eaten !== null ? targets.calories - eaten : null;

  return (
    <div>
      <Section
        title="Fuel"
        aside={left === null ? null : left >= 0 ? `${whole(left)} kcal left` : `${whole(-left)} kcal over`}
      >
        {nutrition.error && <Problem error={nutrition.error} onRetry={nutrition.refresh} />}

        {/* Today starts at zero and fills up. On a past day, zero would claim
            you ate nothing, when really nothing was written down. */}
        {eaten === null && day !== today ? (
          <p className="mt-5 text-muted">No food logged this day.</p>
        ) : (
          <>
            <p className="mt-5 flex items-baseline gap-2.5">
              <span className="figure text-[2.75rem]">{eaten === null ? "0" : whole(eaten)}</span>
              <span className="text-muted">
                {targets.calories ? `of ${whole(targets.calories)} kcal` : "kcal"}
              </span>
            </p>
            <Ticks value={eaten} target={targets.calories} per={100} tall label="Calories, in hundreds" />

            <dl className="mt-6 space-y-4">
              {/* A tick is 10 g, or 5 g for fat: fat targets are small, and at
                  10 g each there would be too few ticks to read. */}
              <Macro name="Protein" value={data.protein_g} target={targets.protein_g} per={10} />
              <Macro name="Carbs" value={data.carbs_g} target={targets.carbs_g} per={10} />
              <Macro name="Fat" value={data.fat_g} target={targets.fat_g} per={5} />
            </dl>
          </>
        )}
        <p className="mt-4 text-sm">
          <TextButton onClick={() => setDialog("targets")}>
            {targets.calories || targets.protein_g ? "Change targets" : "Set daily targets"}
          </TextButton>
        </p>
      </Section>

      <Meals
        data={data}
        onChange={nutrition.setData}
        onAdd={() => setDialog("food")}
        onSelect={onSelect}
      />

      <Bodyweight
        day={day}
        bodyweight={bodyweight}
        units={units}
        onLog={() => setDialog("weight")}
      />

      {dialog === "food" && (
        <FoodDialog
          day={day}
          today={today}
          foods={foods}
          onClose={close}
          onLogged={(updated) => {
            nutrition.setData(updated);
            close();
          }}
        />
      )}
      {dialog === "targets" && (
        <TargetsDialog
          targets={targets}
          onClose={close}
          onSaved={(saved) => {
            nutrition.setData({ ...data, targets: saved });
            close();
          }}
        />
      )}
      {dialog === "weight" && (
        <WeighInDialog
          day={day}
          units={units}
          latest={bodyweight.data?.at(-1)?.weight_kg}
          onClose={close}
          onSaved={() => {
            bodyweight.refresh();
            close();
          }}
        />
      )}
    </div>
  );
}

/**
 * A row of ticks, each worth a fixed amount: lit for eaten, dim for left.
 *
 * Countable, unlike a bar. Without a target there is nothing left to show,
 * so only the lit ones appear.
 */
function Ticks({ value, target, per, tall = false, label }) {
  const lit = Math.round((value ?? 0) / per);
  const total = target ? Math.round(target / per) : lit;
  if (!total) return null;

  return (
    <div
      role="img"
      aria-label={`${label}: ${whole(value ?? 0)}${target ? ` of ${whole(target)}` : ""}`}
      className={`flex justify-between ${tall ? "mt-3 h-5" : "h-3.5"} ${target ? "" : "max-w-full !justify-start gap-1.5 overflow-hidden"}`}
    >
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className={`w-0.5 shrink-0 ${i < lit ? "bg-fuel" : "bg-edge"}`} />
      ))}
    </div>
  );
}

function Macro({ name, value, target, per }) {
  return (
    <div className="grid grid-cols-[4rem_1fr_7rem] items-center gap-4 text-sm">
      <dt className="text-muted">{name}</dt>
      <dd className="contents">
        <Ticks value={value} target={target} per={per} label={name} />
        <span className="tnum col-start-3 text-right text-muted">
          <span className="text-ink">{whole(value ?? 0)}</span>
          {target ? ` of ${whole(target)} g` : " g"}
        </span>
      </dd>
    </div>
  );
}

/** "Egg whites, whole eggs and oats" */
const foodList = (entries) =>
  capitalise(list(entries.map((entry) => foodLabel(entry.food_name).toLowerCase())));

function Meals({ data, onChange, onAdd, onSelect }) {
  const [open, setOpen] = useState(null);

  const rows = useMemo(() => {
    const byMeal = new Map(MEALS.map((meal) => [meal, []]));
    for (const entry of data.entries) {
      const meal = entry.meal ?? "other";
      byMeal.set(meal, [...(byMeal.get(meal) ?? []), entry]);
    }
    return [...byMeal];
  }, [data.entries]);

  return (
    <div className="mt-8 border-t border-rule">
      {rows.map(([meal, entries]) => {
        const isOpen = open === meal && entries.length > 0;
        return (
          <div key={meal} className="border-b border-rule">
            <button
              type="button"
              disabled={!entries.length}
              aria-expanded={isOpen}
              onClick={() => setOpen(isOpen ? null : meal)}
              className="grid w-full grid-cols-[5rem_1fr_auto] items-baseline gap-3 py-2.5 text-left"
            >
              <span className={entries.length ? "" : "text-muted"}>{capitalise(meal)}</span>
              <span className="truncate text-sm text-muted">
                {entries.length ? foodList(entries) : "Nothing yet"}
              </span>
              <span className="tnum">
                {entries.length ? whole(entries.reduce((sum, e) => sum + e.calories, 0)) : ""}
              </span>
            </button>
            {isOpen && (
              <ul className="pb-3">
                {entries.map((entry) => (
                  <Entry key={entry.id} entry={entry} onRemoved={onChange} />
                ))}
              </ul>
            )}
          </div>
        );
      })}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-3.5 text-sm">
        <Button variant="secondary" size="sm" onClick={onAdd}>
          Add food
        </Button>
        {!data.entries.length && data.last_logged_on && (
          <TextButton onClick={() => onSelect(data.last_logged_on)}>
            Last logged {weekdayDate(data.last_logged_on)}
          </TextButton>
        )}
      </div>
    </div>
  );
}

function Entry({ entry, onRemoved }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      onRemoved(await api.removeFood(entry.id));
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  return (
    <li className="py-1 text-sm text-muted">
      <div className="flex items-center gap-3 sm:pl-[5.75rem]">
        <span className="min-w-0 flex-1 truncate">
          {entry.food_name}, {whole(entry.quantity_g)} g
        </span>
        <span className="tnum">{whole(entry.calories)}</span>
        <TextButton onClick={remove} disabled={busy} aria-label={`Remove ${entry.food_name}`}>
          Remove
        </TextButton>
      </div>
      {error && <Problem error={error} className="py-1" />}
    </li>
  );
}

/**
 * First week against last week, not first weigh-in against last. Weight
 * moves a kilo a day on water alone, so two single readings say nothing.
 */
function trend(entries, units) {
  if (entries.length < 8) return null;
  const mean = (rows) => rows.reduce((sum, r) => sum + r.weight_kg, 0) / rows.length;
  const n = Math.min(7, Math.floor(entries.length / 2));
  const change = mean(entries.slice(-n)) - mean(entries.slice(0, n));
  if (Math.abs(change) < 0.4) return "Level over 30 days";
  return `${signed(units.fromKg(change))} ${units.unit} over 30 days`;
}

function Bodyweight({ day, bodyweight, units, onLog }) {
  const entries = bodyweight.data ?? [];
  const latest = entries.at(-1);

  return (
    <div className="mt-6 flex flex-wrap items-baseline gap-x-4 gap-y-1 border-y border-rule py-3">
      <span className="text-muted">Bodyweight</span>
      {bodyweight.error ? (
        <Problem error={bodyweight.error} onRetry={bodyweight.refresh} className="ml-auto" />
      ) : (
        <span className="ml-auto text-right">
          {latest ? units.weight(latest.weight_kg) : "Not logged"}
          <span className="ml-2.5 text-sm text-muted">
            {latest && (latest.measured_on === day ? trend(entries, units) : `on ${shortDate(latest.measured_on)}`)}
          </span>
        </span>
      )}
      <TextButton onClick={onLog} className="text-sm">
        {latest?.measured_on === day ? "Change" : "Log"}
      </TextButton>
    </div>
  );
}
