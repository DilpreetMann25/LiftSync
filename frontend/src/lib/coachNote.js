/**
 * The coach's line at the top of a day.
 *
 * Plain rules, not the AI: it has to appear instantly, on every day, for
 * free. The AI coach takes 10 to 30 seconds and has its own screen. So
 * nothing here gives advice; it only says what the numbers already show.
 */

import { list } from "./format.js";

/** Within 5% of the target counts as hitting it. Nobody eats to the gram. */
const CLOSE = 0.05;

function trainingLine({ workouts, isToday }) {
  if (!workouts.length) return isToday ? "Nothing trained yet today." : "Rest day.";

  const bests = workouts.flatMap((w) => w.exercises.filter((e) => e.is_best));
  // The same lift can appear twice in one session.
  const names = [...new Set(bests.map((e) => e.exercise_name))];
  if (names.length > 3) return `New bests on ${names.length} lifts.`;
  if (names.length) return `New best on ${list(names)}.`;
  return "No new bests this time.";
}

function foodLine({ nutrition, isToday }) {
  const eaten = nutrition?.protein_g;
  const target = nutrition?.targets?.protein_g;
  if (eaten == null || !target) return "";

  const gap = Math.round(target - eaten);
  if (gap <= target * CLOSE) return "Protein is where it should be.";
  return isToday ? `${gap} g of protein to go.` : `Protein came in ${gap} g short.`;
}

function stallLine({ plateaus }) {
  if (!plateaus?.length) return "";
  const [worst, ...others] = plateaus;
  const weeks = Math.floor(worst.weeks_since_best);
  const rest = others.length ? `, and ${others.length} more ${others.length === 1 ? "lift is" : "lifts are"} stuck too` : "";
  return `${worst.exercise_name} has gone ${weeks} weeks without a new best${rest}.`;
}

export function coachNote(day) {
  return [trainingLine(day), foodLine(day), stallLine(day)].filter(Boolean).join(" ");
}
