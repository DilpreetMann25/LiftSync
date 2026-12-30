/** Rules about lifts and sessions, kept apart from how they are drawn. */

import { addDays, weekStart } from "./dates.js";

/** Estimated one-rep max (Epley). Must match E1RM in app/analytics.py. */
export const e1rm = (weight, reps) => weight * (1 + reps / 30);

/**
 * What kind of progress a lift can show.
 *
 *   loaded      weight on the bar      -> estimated 1RM, more is better
 *   bodyweight  no weight at all       -> reps in the best set
 *   assisted    help from the machine  -> LESS help is better
 *
 * e1RM is weight times something, so without weight it is always zero and
 * the usual chart would be a flat line.
 */
export function liftKind(points) {
  if (!points.length || points.some((p) => p.top_weight > 0)) return "loaded";
  return points.some((p) => p.assistance > 0) ? "assisted" : "bodyweight";
}

/** For each kind: which number to follow, and which way is up. */
export const METRICS = {
  loaded: {
    label: "Estimated 1RM",
    isWeight: true,
    value: (p) => p.e1rm,
    better: (a, b) => a > b,
  },
  bodyweight: {
    label: "Most reps in a set",
    isWeight: false,
    value: (p) => p.top_reps,
    better: (a, b) => a > b,
  },
  assisted: {
    label: "Help from the machine",
    isWeight: true,
    value: (p) => p.assistance,
    better: (a, b) => a < b,
  },
};

/**
 * Mark the sessions that set a new best, oldest first.
 *
 * Strictly better. Matching an old best is not a new one: a lift stuck at
 * 60 kg for a month would otherwise be congratulated every session. The
 * first session has nothing to beat, so it is never a new best either.
 */
export function markBests(points, metric) {
  let best = null;
  return points.map((point) => {
    const value = metric.value(point);
    const isBest = best !== null && metric.better(value, best);
    if (best === null || metric.better(value, best)) best = value;
    return { ...point, value, isBest, bestSoFar: best };
  });
}

/** The set worth making bold: the highest estimated 1RM of the session. */
export function topSetId(sets) {
  const score = (s) => (s.weight_kg > 0 ? e1rm(s.weight_kg, s.reps) : s.reps - s.assistance_kg * 100);
  const working = sets.filter((s) => !s.is_warmup);
  if (working.length < 2) return null; // nothing to stand out from
  return working.reduce((a, b) => (score(b) > score(a) ? b : a)).id;
}

/**
 * Total lifted per week, one entry for every week including empty ones.
 *
 * Added up from whole workouts. Adding up the per-muscle numbers instead
 * would count a bench press three times, once each for chest, shoulders
 * and triceps, and show about double what was really lifted.
 */
export function weeklyVolume(workouts, weeks, today) {
  const thisWeek = weekStart(today);
  const totals = new Map();
  for (let i = weeks - 1; i >= 0; i--) totals.set(addDays(thisWeek, -7 * i), 0);

  for (const workout of workouts) {
    const week = weekStart(workout.performed_on);
    if (totals.has(week)) totals.set(week, totals.get(week) + workout.total_volume_kg);
  }
  return [...totals].map(([week, volume]) => ({ week, volume, partial: week === thisWeek }));
}
