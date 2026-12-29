/** Small formatting helpers, kept together so output stays consistent. */

/** Volume runs to five digits, so 12400 reads better as 12.4k. */
export function volume(value) {
  if (value === null || value === undefined) return "—";
  const n = Number(value);
  if (n >= 10000) return `${(n / 1000).toFixed(1)}k`;
  return n.toFixed(0);
}

/**
 * Today as YYYY-MM-DD in the user's own time zone.
 *
 * Not toISOString(), which converts to UTC first: from late afternoon in
 * Vancouver that is already tomorrow.
 */
export function todayISO() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

export function shortDate(iso) {
  if (!iso) return "—";
  return new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
  });
}

export function fullDate(iso) {
  if (!iso) return "—";
  return new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** For full timestamps. The helpers above take a bare date instead. */
export function dateTime(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function relativeDays(iso) {
  if (!iso) return "—";
  // Midnight to midnight. Measuring from the current time would round up
  // after noon, and this morning's workout would read "yesterday".
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const days = Math.round((midnight - new Date(`${iso}T00:00:00`)) / 86400000);
  // Below zero happens too: a date set by the server, which runs on UTC,
  // can already be tomorrow for someone in Vancouver.
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  if (days < 14) return "last week";
  return `${Math.floor(days / 7)} weeks ago`;
}

/** Signed, so a change of +2.5 reads unambiguously. */
export function delta(value, suffix = "") {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  const sign = n > 0 ? "+" : "";
  return `${sign}${n.toFixed(1)}${suffix}`;
}

/** front_delts -> Front Delts */
export function muscleLabel(name) {
  return name
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}
