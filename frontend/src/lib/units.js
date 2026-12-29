/**
 * Kilograms or pounds.
 *
 * The database and the API only ever hold kilograms. Conversion happens
 * here, at the last moment before a number is shown and the first moment
 * after one is typed. Storing both, or whichever was typed, is how an app
 * ends up adding pounds to kilograms.
 */

import { useMemo } from "react";
import { useAuth } from "../context/AuthContext";
import { volume } from "./format";

const KG_PER_LB = 0.45359237; // exact, by definition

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

  return {
    unit,
    fromKg,
    toKg,
    /** 61.23 -> "135.0 lb" */
    weight: (kg) =>
      kg === null || kg === undefined ? "—" : `${fromKg(kg).toFixed(1)} ${unit}`,
    /** Same, for the big totals: 24200 -> "53.4k lb" */
    volume: (kg) =>
      kg === null || kg === undefined ? "—" : `${volume(fromKg(kg))} ${unit}`,
  };
}

/** The signed-in lifter's units. Changes everywhere at once. */
export function useUnits() {
  const { user } = useAuth();
  return useMemo(() => makeUnits(user?.units), [user?.units]);
}
