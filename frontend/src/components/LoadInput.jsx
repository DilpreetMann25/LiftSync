/** A weight box. Shows kg or lb, but only ever hands back kilograms. */

import { useState } from "react";
import { useUnits } from "../context/useUnits";

/** `fit` makes the box as wide as its number, for the big one on the live
    screen. One ch is the width of a digit. */
const fitted = (fit, text) => (fit ? { width: `${Math.max(2, text.length)}.15ch` } : undefined);

export default function LoadInput({ kg, onChange, fit, ...rest }) {
  const units = useUnits();
  // While typing, the box keeps exactly what was typed. Rewriting it from the
  // kilograms would turn "82." back into "82" before the 5 could be added.
  const [typed, setTyped] = useState(null);
  const shown = kg === null || kg === undefined ? "" : units.figure(kg);

  return (
    <input
      // Not type="number": that hides half-typed values from the page and
      // adds arrows. inputMode still brings up the number pad on a phone.
      type="text"
      inputMode="decimal"
      value={typed ?? shown}
      style={fitted(fit, typed ?? shown)}
      onFocus={(event) => event.target.select()}
      onChange={(event) => {
        // Some keyboards only offer a comma as the decimal point.
        const text = event.target.value.replace(",", ".");
        if (!/^\d{0,4}(\.\d{0,2})?$/.test(text)) return;
        setTyped(text);
        const number = parseFloat(text);
        onChange(Number.isNaN(number) ? null : units.toKg(number));
      }}
      onBlur={() => setTyped(null)}
      {...rest}
    />
  );
}

export function RepsInput({ reps, onChange, fit, ...rest }) {
  return (
    <input
      type="text"
      inputMode="numeric"
      value={reps ?? ""}
      style={fitted(fit, String(reps ?? ""))}
      onFocus={(event) => event.target.select()}
      onChange={(event) => {
        if (!/^\d{0,3}$/.test(event.target.value)) return;
        const number = parseInt(event.target.value, 10);
        // 100 is the most the API accepts for one set.
        onChange(number > 0 ? Math.min(number, 100) : null);
      }}
      {...rest}
    />
  );
}
