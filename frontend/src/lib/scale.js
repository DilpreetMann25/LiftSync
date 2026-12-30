/** The arithmetic behind the charts. Small enough not to need a library. */

/** Map a number from one range onto another: kilos onto pixels, say. */
export function linear([fromLow, fromHigh], [toLow, toHigh]) {
  const span = fromHigh - fromLow || 1; // a flat series would divide by zero
  return (value) => toLow + ((value - fromLow) / span) * (toHigh - toLow);
}

/**
 * Round axis numbers that cover a range.
 *
 * Steps are 1, 2, 2.5 or 5 times a power of ten, because people read
 * 60 / 80 / 100 at a glance and 57.3 / 78.1 / 98.9 not at all.
 */
export function niceTicks(min, max, count = 4) {
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const rough = (max - min) / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].find((m) => m * power >= rough) * power;

  const ticks = [];
  const first = Math.floor(min / step) * step;
  for (let i = 0; first + i * step < max + step; i++) {
    // toFixed clears floating point dust such as 0.30000000000000004.
    ticks.push(Number((first + i * step).toFixed(6)));
  }
  return ticks;
}
