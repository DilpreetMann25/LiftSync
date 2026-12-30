/**
 * Dates as "YYYY-MM-DD" strings, always in the lifter's own time zone.
 *
 * Strings, because a training day has no time in it. Written this way they
 * also sort and compare correctly as plain text.
 */

const pad = (n) => String(n).padStart(2, "0");

function toISO(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** T00:00:00 with no zone means local midnight. Without it, JS assumes UTC. */
const toDate = (iso) => new Date(`${iso}T00:00:00`);

/** Not toISOString(): in Vancouver that is already tomorrow by late afternoon. */
export const todayISO = () => toISO(new Date());

export function addDays(iso, n) {
  const date = toDate(iso);
  date.setDate(date.getDate() + n);
  return toISO(date);
}

/** Whole days from a to b. Rounded, because a day is 23 or 25 hours twice a year. */
export const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / 86_400_000);

/** The Monday of that week, matching how the server groups weeks. */
export function weekStart(iso) {
  const weekday = (toDate(iso).getDay() + 6) % 7; // Monday = 0
  return addDays(iso, -weekday);
}

/** A real date, not just the right shape: "2026-02-31" is refused. */
export function isISODate(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text ?? "")) return false;
  const date = toDate(text);
  return !Number.isNaN(date.getTime()) && toISO(date) === text;
}

const formatter = (options) => (iso) =>
  iso ? toDate(iso).toLocaleDateString(undefined, options) : "";

/** Friday, October 9 */
export const longDate = formatter({ weekday: "long", month: "long", day: "numeric" });
/** Fri, Oct 9 */
export const weekdayDate = formatter({ weekday: "short", month: "short", day: "numeric" });
/** Oct 9 */
export const shortDate = formatter({ month: "short", day: "numeric" });
/** Oct */
export const monthName = formatter({ month: "short" });

/** "today", "yesterday", "13 days ago" */
export function relativeDay(iso, today = todayISO()) {
  const days = daysBetween(iso, today);
  // Below zero can happen: the server runs on UTC and may be a day ahead.
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  return `${days} days ago`;
}
