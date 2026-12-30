/**
 * Works out what someone typed in the bar at the bottom of Today.
 *
 *   "200g chicken"      -> log a food
 *   "78.4 kg" / "weighed 78.4"  -> log bodyweight
 *   anything else       -> a question for the coach
 *
 * Rules rather than an AI call, so the answer can be shown while typing.
 * The bar always says what it is about to do before Enter does it, which
 * is what makes guessing acceptable here.
 */

import { KG_PER_LB } from "./units.js";

const MEALS = ["breakfast", "lunch", "snack", "dinner"];

/** Words that say how, not what. "I had 200g of chicken for lunch". */
const FILLER = new Set(["i", "had", "ate", "of", "for", "a", "an", "the", "some", "log", "add", "my", "at", "with"]);

const AMOUNT = /(\d+(?:\.\d+)?)\s*(kg|g|grams?)\b/i;
const BODYWEIGHT =
  /^(?:(?:i\s+)?(?:weighed|weigh|weight|bodyweight|body\s+weight|bw)\s*(?:in)?\s*(?:at|is|:)?\s*)(\d+(?:\.\d+)?)\s*(kg|lbs?)?$/i;
const BARE_WEIGHT = /^(\d+(?:\.\d+)?)\s*(kg|lbs?)$/i;

export function mealForHour(hour) {
  if (hour < 11) return "breakfast";
  if (hour < 15) return "lunch";
  if (hour < 18) return "snack";
  return "dinner";
}

const wordsOf = (text) => text.toLowerCase().match(/[a-z]+/g) ?? [];

/**
 * The food whose name contains every word typed.
 *
 * Words match from their start, so "chick" finds chicken but "rice" does
 * not find "licorice". When several fit, the shortest name wins: "milk"
 * means milk, not a longer name that mentions it.
 */
export function findFood(words, foods) {
  if (!words.length) return null;
  // "eggs" should find "Egg whites" and "banana" should find "Bananas".
  const stem = (word) => (word.length > 3 ? word.replace(/s$/, "") : word);
  const matches = foods.filter((food) => {
    const name = wordsOf(food.name);
    return words.every((word) => name.some((part) => part.startsWith(stem(word))));
  });
  return matches.sort((a, b) => a.name.length - b.name.length)[0] ?? null;
}

export function readEntry(text, { foods = [], unit = "kg", hour = 12 } = {}) {
  const input = text.trim();
  if (!input) return null;

  const weighIn = input.match(BODYWEIGHT) ?? input.match(BARE_WEIGHT);
  if (weighIn) {
    const typedUnit = weighIn[2]?.toLowerCase().replace(/s$/, "") ?? unit;
    const kg = Number(weighIn[1]) * (typedUnit === "lb" ? KG_PER_LB : 1);
    // The database's own limits. Outside them it is not a bodyweight.
    if (kg > 20 && kg < 400) return { kind: "bodyweight", kg };
  }

  if (!input.endsWith("?")) {
    const amount = input.match(AMOUNT);
    const words = wordsOf(input.replace(AMOUNT, " "));
    const meal = words.find((word) => MEALS.includes(word)) ?? mealForHour(hour);
    const food = findFood(
      words.filter((word) => !MEALS.includes(word) && !FILLER.has(word)),
      foods
    );

    if (food && amount) {
      const grams = Number(amount[1]) * (amount[2].toLowerCase() === "kg" ? 1000 : 1);
      if (grams > 0 && grams <= 5000) return { kind: "food", food, grams, meal };
    }
    // Clearly a food, but no amount yet. Asking the coach about "banana"
    // would waste half a minute, so hold off instead.
    if (food && !amount) return { kind: "needs-amount", food };
    if (amount && !food && words.length) return { kind: "unknown-food" };
  }

  // 5 is the shortest question the API accepts.
  return input.length >= 5 ? { kind: "question", question: input } : null;
}
