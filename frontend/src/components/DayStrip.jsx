/**
 * The strip along the bottom of Today: one bar per day, as far back as the
 * history goes. Tap a day to open it, drag to run along them, or use the
 * arrow keys.
 *
 * It is one control, not four hundred buttons. To a keyboard or a screen
 * reader it is a slider whose value is a date.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { addDays, daysBetween, monthName, weekdayDate } from "../lib/dates";

const PITCH = 13; // pixels per day
const HEIGHT = 46; // tallest bar

/**
 * `workouts` is null until the history has loaded, and stays null if it
 * can't be. The strip still works then, but shows no bars and says nothing
 * about rest: "not loaded" and "didn't train" are different things.
 */

/** At least three months, so a new account still sees a strip. */
const MIN_DAYS = 92;
const MAX_DAYS = 400;

export default function DayStrip({ workouts, selected, today, onSelect, units }) {
  const scroller = useRef(null);
  const [hovered, setHovered] = useState(null);

  const { days, peak } = useMemo(() => {
    const volumes = new Map();
    for (const w of workouts ?? []) {
      volumes.set(w.performed_on, (volumes.get(w.performed_on) ?? 0) + w.total_volume_kg);
    }
    const oldest = workouts?.at(-1)?.performed_on ?? today;
    const back = Math.min(Math.max(daysBetween(oldest, today), MIN_DAYS), MAX_DAYS);
    const days = Array.from({ length: back + 1 }, (_, i) => {
      const date = addDays(today, i - back);
      // `undefined` for a rest day. A bodyweight-only session is a real
      // workout with zero volume, and must not look like rest.
      return { date, volume: volumes.get(date) };
    });
    return { days, peak: Math.max(1, ...volumes.values()) };
  }, [workouts, today]);

  const last = days.length - 1;
  const selectedIndex = Math.min(Math.max(last - daysBetween(selected, today), 0), last);
  const width = days.length * PITCH;
  const centre = (index) => index * PITCH + PITCH / 2;

  // Keep the chosen day in view, but leave the strip still when it already is.
  useEffect(() => {
    const el = scroller.current;
    const x = centre(selectedIndex);
    const margin = 60;
    if (x < el.scrollLeft + margin || x > el.scrollLeft + el.clientWidth - margin) {
      el.scrollLeft = x - el.clientWidth / 2;
    }
  }, [selectedIndex, days.length]);

  const describe = ({ date, volume }) => {
    const name = date === today ? "Today" : weekdayDate(date);
    if (!workouts) return name;
    if (volume === undefined) return `${name}, ${date === today ? "nothing yet" : "rest"}`;
    return `${name}, ${volume ? units.volume(volume) : "bodyweight only"}`;
  };

  const dayAt = (event) => {
    const box = event.currentTarget.getBoundingClientRect();
    const index = Math.floor((event.clientX - box.left) / PITCH);
    return days[Math.min(Math.max(index, 0), last)];
  };

  const move = (steps) => {
    const next = days[Math.min(Math.max(selectedIndex + steps, 0), last)];
    if (next.date !== selected) onSelect(next.date);
  };

  function onKeyDown(event) {
    const steps = { ArrowLeft: -1, ArrowRight: 1, PageUp: -7, PageDown: 7, Home: -last, End: last };
    if (!(event.key in steps)) return;
    event.preventDefault(); // otherwise the arrows scroll the page as well
    move(steps[event.key]);
  }

  const shown = hovered ?? days[selectedIndex];
  const shownIndex = hovered ? days.indexOf(hovered) : selectedIndex;

  return (
    // The focus ring would be wider than the screen, so the strip lifts instead.
    <div className="border-t border-rule bg-ground transition-colors has-[[role=slider]:focus-visible]:bg-raised">
      <div className="flex h-9 items-center justify-between px-5 text-[0.8125rem] text-muted">
        <span>Daily volume</span>
        <div className="flex items-center gap-1">
          <Step label="Day before" onClick={() => move(-1)} disabled={selectedIndex === 0} d="M7.5 2.5 4 6l3.5 3.5" />
          <Step label="Day after" onClick={() => move(1)} disabled={selectedIndex === last} d="M4.5 2.5 8 6l-3.5 3.5" />
          {/* Stays in place when unavailable, so the arrows never move. */}
          <button
            type="button"
            onClick={() => onSelect(today)}
            disabled={selected === today}
            className="ml-1 h-7 rounded-full border border-rule px-3 text-ink transition-opacity hover:border-muted disabled:opacity-40"
          >
            Today
          </button>
        </div>
      </div>

      <div ref={scroller} className="no-scrollbar overflow-x-auto">
        <div
          role="slider"
          tabIndex={0}
          aria-label="Day shown"
          aria-valuemin={0}
          aria-valuemax={last}
          aria-valuenow={selectedIndex}
          aria-valuetext={describe(days[selectedIndex])}
          onKeyDown={onKeyDown}
          onClick={(event) => onSelect(dayAt(event).date)}
          onPointerMove={(event) => {
            // Touch is left alone: there, sliding a finger scrolls the strip.
            if (event.pointerType === "touch") return;
            const day = dayAt(event);
            setHovered(day);
            if (event.buttons === 1 && day.date !== selected) onSelect(day.date);
          }}
          onPointerLeave={() => setHovered(null)}
          // ml-auto keeps today at the right edge when the strip is shorter
          // than the screen.
          className="relative ml-auto cursor-pointer touch-pan-x select-none outline-none"
          style={{ width, height: HEIGHT + 46 }}
        >
          <svg width={width} height={HEIGHT + 46} className="block" aria-hidden="true">
            {(workouts ? days : []).map(({ date, volume }, i) => {
              const isShown = i === shownIndex;
              // Never shorter than 5px, so a light day still reads as a day.
              const height = volume === undefined ? 2 : Math.max(5, (volume / peak) * HEIGHT);
              return (
                <rect
                  key={date}
                  x={centre(i) - 1}
                  y={22 + HEIGHT - height}
                  width={2}
                  height={height}
                  className={isShown ? "fill-ink" : volume === undefined ? "fill-edge" : "fill-work"}
                />
              );
            })}

            {/* The marker: a dot above the day being shown. */}
            <circle cx={centre(shownIndex)} cy={18} r={3} className="fill-ink" />
            <path d={`M${centre(shownIndex)} 18V${22 + HEIGHT}`} className="stroke-ink" strokeWidth={1} opacity={0.5} />

            {days.map(({ date }, i) =>
              date.endsWith("-01") && last - i > 5 ? (
                <text key={date} x={centre(i)} y={HEIGHT + 40} textAnchor="middle" className="fill-muted text-[0.75rem]">
                  {monthName(date)}
                </text>
              ) : null
            )}
            <text x={width - 6} y={HEIGHT + 40} textAnchor="end" className="fill-ink text-[0.75rem]">
              Today
            </text>
          </svg>

          {/* HTML rather than SVG text, so it can be held inside the edges. */}
          <div
            className="tnum pointer-events-none absolute -top-0.5 whitespace-nowrap px-1 text-[0.8125rem] leading-4"
            style={
              shownIndex > last - 8
                ? { right: 2 }
                : shownIndex < 8
                  ? { left: 2 }
                  : { left: centre(shownIndex), transform: "translateX(-50%)" }
            }
          >
            {describe(shown)}
          </div>
        </div>
      </div>
    </div>
  );
}

function Step({ label, d, ...rest }) {
  return (
    <button
      type="button"
      aria-label={label}
      className="flex h-7 w-8 items-center justify-center rounded-full text-ink transition-colors hover:bg-raised disabled:opacity-30"
      {...rest}
    >
      <svg viewBox="0 0 12 12" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
        <path d={d} />
      </svg>
    </button>
  );
}
