/** Turning numbers and names into text. Dates live in dates.js. */

/** 13520.4 -> "13,520" */
export const whole = (n) => Math.round(Number(n)).toLocaleString();

/** 82.5 -> "82.5", 80 -> "80". The way plates are written on a whiteboard. */
export const plain = (n) => String(Number(Number(n).toFixed(1)));

/** Always signed: "+2.5", "-1", "0". Uses a real minus sign. */
export function signed(n, digits = 1) {
  const value = Number(Number(n).toFixed(digits));
  return value > 0 ? `+${value}` : value < 0 ? `−${Math.abs(value)}` : "0";
}

export const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;

/** ["a","b","c"] -> "a, b and c" */
export function list(items) {
  if (items.length < 2) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

export const capitalise = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/** front_delts -> Front delts */
export const muscleLabel = (name) => capitalise(name.replaceAll("_", " "));

/** "Chicken Breast (raw)" -> "Chicken breast". The bracket matters when
    choosing a food, not when reading back what you ate. */
export function foodLabel(name) {
  return capitalise(name.replace(/\s*\([^)]*\)/g, "").toLowerCase());
}

/** For full timestamps, such as when a sync ran. */
export function dateTime(iso) {
  if (!iso) return "Never";
  return new Date(iso).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}
