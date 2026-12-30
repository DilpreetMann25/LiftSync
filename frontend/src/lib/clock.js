/** Durations as text. Kept from dates.js, which only deals in whole days. */

const pad = (n) => String(n).padStart(2, "0");

/** 95 -> "1:35", 3725 -> "1:02:05" */
export function clock(seconds) {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

/** 0 -> "No rest", 45 -> "45 s", 120 -> "2 min", 150 -> "2 min 30" */
export function restLabel(seconds) {
  if (!seconds) return "No rest";
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  if (!m) return `${s} s`;
  return s ? `${m} min ${s}` : `${m} min`;
}
