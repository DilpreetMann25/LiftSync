/** One box for the quick things: log a food, log a weight, ask the coach. */

import { useState } from "react";
import { useNavigate } from "react-router";
import { api } from "../lib/api";
import { readEntry } from "../lib/ask";
import { shortDate } from "../lib/dates";
import { foodLabel, whole } from "../lib/format";
import { Button } from "./ui";

const kcal = (food, grams) => whole((food.calories_per_100g * grams) / 100);

export default function AskBar({ day, today, foods, units, onFood, onBodyweight }) {
  const navigate = useNavigate();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  // What just happened, or what went wrong. Replaced as soon as they type.
  const [message, setMessage] = useState(null);

  const entry = readEntry(text, {
    foods: foods ?? [],
    unit: units.unit,
    hour: new Date().getHours(),
  });
  const when = day === today ? "" : ` on ${shortDate(day)}`;

  // Say what Enter will do before it does it. The box is guessing, and a
  // guess you can see is fine; one you find out about later is not.
  const preview = {
    food: () =>
      `Logs ${whole(entry.grams)} g of ${foodLabel(entry.food.name).toLowerCase()} to ${entry.meal}${when}, ${kcal(entry.food, entry.grams)} kcal`,
    bodyweight: () => `Logs your bodyweight as ${units.weight(entry.kg)}${when}`,
    "needs-amount": () => `Add an amount to log ${foodLabel(entry.food.name).toLowerCase()}, like 150 g`,
    "unknown-food": () => "That food isn't in your list yet. Use Add food to create it.",
    question: () => "Asks the coach. Takes up to 30 seconds.",
  }[entry?.kind]?.();

  const canSend = ["food", "bodyweight", "question"].includes(entry?.kind);

  async function submit(event) {
    event.preventDefault();
    if (!canSend || busy) return;

    if (entry.kind === "question") {
      navigate("/coach", { state: { question: entry.question } });
      return;
    }

    setBusy(true);
    try {
      if (entry.kind === "food") {
        onFood(
          await api.logFood({
            logged_on: day,
            food_item_id: entry.food.id,
            quantity_g: entry.grams,
            meal: entry.meal,
          })
        );
        setMessage({ text: `Logged to ${entry.meal}${when}.` });
      } else {
        await api.logBodyweight({ measured_on: day, weight_kg: entry.kg });
        onBodyweight();
        setMessage({ text: `Bodyweight logged${when}.` });
      }
      setText("");
    } catch (err) {
      setMessage({ text: err.message, failed: true });
    } finally {
      setBusy(false);
    }
  }

  const line = text ? (message?.failed ? message : { text: preview }) : message;

  return (
    <form
      onSubmit={submit}
      className="pointer-events-auto mx-auto w-full max-w-[40rem] rounded-2xl border border-rule bg-raised shadow-[0_12px_40px_rgb(8_9_12/0.55)] transition-colors focus-within:border-muted"
    >
      <p
        role="status"
        className={`tnum px-4 text-sm ${line?.text ? "pt-2.5" : ""} ${line?.failed ? "text-alert" : "text-muted"}`}
      >
        {line?.text}
      </p>
      <div className="flex items-center gap-2 p-1.5 pl-4">
        <input
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setMessage(null);
          }}
          placeholder="Log food, or ask your coach"
          aria-label="Log food or bodyweight, or ask your coach"
          maxLength={1000}
          enterKeyHint="send"
          className="h-10 min-w-0 flex-1 bg-transparent text-base placeholder-muted outline-none"
        />
        <Button type="submit" loading={busy} disabled={!canSend}>
          {entry?.kind === "question" ? "Ask" : "Log"}
        </Button>
      </div>
    </form>
  );
}
