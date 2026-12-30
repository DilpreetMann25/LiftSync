/**
 * Kilograms or pounds.
 *
 * The database and the API only ever hold kilograms. Conversion happens
 * here, at the last moment before a number is shown and the first moment
 * after one is typed. Storing both, or whichever was typed, is how an app
 * ends up adding pounds to kilograms.
 */

import { plain, whole } from "./format.js";

export const KG_PER_LB = 0.45359237; // exact, by definition

export function makeUnits(preference) {
  const imperial = preference === "imperial";
  const unit = imperial ? "lb" : "kg";

  // Missing stays missing. Number(null) is 0, and "0 lb" is a claim
  // about the data that "no value" is not.
  const fromKg = (kg) => {
    if (kg === null || kg === undefined) return kg;
    return imperial ? Number(kg) / KG_PER_LB : Number(kg);
  };

  // Not rounded here. The database column keeps two decimals, which is
  // plenty: 135 lb is stored as 61.23 kg and comes back as 135.0.
  const toKg = (value) => (imperial ? Number(value) * KG_PER_LB : Number(value));

  const step = imperial ? 5 : 2.5;

  return {
    unit,
    fromKg,
    toKg,
    /** 61.23 -> "135" */
    figure: (kg) => plain(fromKg(kg)),
    /** 61.23 -> "135 lb" */
    weight: (kg) => `${plain(fromKg(kg))} ${unit}`,
    /**
     * One plate up or down, landing on a round number: 61 kg goes to 62.5.
     *
     * The slack is for pounds. 135 lb is saved as 61.23 kg, which reads back
     * as 134.99, and without it "up" would go from 135 to 135.
     */
    nudge: (kg, direction) => {
      const steps = (fromKg(kg) ?? 0) / step;
      const next = direction > 0 ? Math.floor(steps + 0.02) + 1 : Math.ceil(steps - 0.02) - 1;
      return toKg(Math.max(0, next * step));
    },
    /** For totals: 24200 -> "53,352 lb" */
    volume: (kg) => `${whole(fromKg(kg))} ${unit}`,
  };
}
