/**
 * The charts, drawn as plain SVG.
 *
 * A chart is two scales (value to pixels, date to pixels) and some shapes
 * placed with them; the scales are in lib/scale.js. Doing it here instead
 * of with a library cut the download by more than half and lets the charts
 * look like the rest of the app.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { daysBetween, monthName, shortDate, weekdayDate } from "../lib/dates";
import { linear, niceTicks } from "../lib/scale";

/** Width of an element, kept current. SVG needs real pixels to draw in. */
function useWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

const PAD = { top: 12, right: 14, bottom: 28, left: 46 };

function Tooltip({ x, width, title, children }) {
  // Flips to the other side past the middle, so it never leaves the chart.
  const side = x > width / 2 ? { right: width - x + 14 } : { left: x + 14 };
  return (
    <div
      className="pointer-events-none absolute top-1 z-10 min-w-36 rounded-lg border border-rule bg-raised px-3 py-2 text-sm shadow-xl"
      style={side}
    >
      <div className="mb-1 text-[0.8125rem] text-muted">{title}</div>
      {children}
    </div>
  );
}

function Grid({ ticks, y, width, format }) {
  return ticks.map((tick) => (
    <g key={tick}>
      <path d={`M${PAD.left} ${y(tick)}H${width - PAD.right}`} className="stroke-rule" />
      <text x={PAD.left - 10} y={y(tick) + 4} textAnchor="end" className="tnum fill-muted text-[0.75rem]">
        {format(tick)}
      </text>
    </g>
  ));
}

/** First day of each month, or a few plain dates when months are too far apart. */
function dateLabels(dates, from, to, width) {
  const span = daysBetween(from, to);
  if (span > 75) {
    const firsts = [];
    const cursor = new Date(`${from}T00:00:00`);
    cursor.setDate(1);
    for (cursor.setMonth(cursor.getMonth() + 1); ; cursor.setMonth(cursor.getMonth() + 1)) {
      const iso = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}-01`;
      if (iso > to) break;
      firsts.push(iso);
    }
    const every = Math.ceil((firsts.length * 48) / width);
    return firsts.filter((_, i) => i % every === 0).map((date) => ({ date, text: monthName(date) }));
  }
  const room = Math.max(2, Math.floor(width / 90));
  const step = Math.max(1, Math.ceil((dates.length - 1) / (room - 1)));
  return dates.filter((_, i) => i % step === 0).map((date) => ({ date, text: shortDate(date) }));
}

/**
 * Lines over time.
 *
 *   series  [{ name, color, to?, points: [{ date, value, isBest? }] }]
 *           `to` makes the name in the legend a link
 *   format  how to write a value in the tooltip
 *
 * Dates sit where they fall on the calendar. Spacing sessions evenly would
 * make a two-week break look like any other gap.
 */
export function LineChart({ series, format, height = 300, label }) {
  const [box, width] = useWidth();
  const [active, setActive] = useState(null);

  const dates = useMemo(
    () => [...new Set(series.flatMap((s) => s.points.map((p) => p.date)))].sort(),
    [series]
  );
  const values = series.flatMap((s) => s.points.map((p) => p.value));

  const ready = width > 0 && dates.length > 0;
  const from = dates[0];
  const to = dates.at(-1);
  // Not from zero: strength moves in small steps, and a zero baseline would
  // flatten a real 10% gain into a straight line. (Bars do start at zero.)
  const ticks = ready ? niceTicks(Math.min(...values), Math.max(...values)) : [0, 1];
  const y = linear([ticks[0], ticks.at(-1)], [height - PAD.bottom, PAD.top]);
  const dayX = linear([0, daysBetween(from ?? "2026-01-01", to ?? "2026-01-01")], [PAD.left + 6, width - PAD.right]);
  const x = (date) => dayX(daysBetween(from, date));

  function onPointerMove(event) {
    const at = event.clientX - event.currentTarget.getBoundingClientRect().left;
    // Snaps to the closest date with data. Nobody can aim at a 2px line.
    setActive(dates.reduce((a, b) => (Math.abs(x(b) - at) < Math.abs(x(a) - at) ? b : a)));
  }

  function onKeyDown(event) {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const index = active ? dates.indexOf(active) + step : dates.length - 1;
    setActive(dates[Math.min(Math.max(index, 0), dates.length - 1)]);
  }

  return (
    <div>
      {series.length > 1 && (
        <ul className="mb-3 flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted">
          {series.map((s) => (
            <li key={s.name} className="flex items-center gap-2">
              <span className="h-0.5 w-4 rounded" style={{ background: s.color }} />
              {s.to ? (
                <Link to={s.to} className="py-1 decoration-edge underline-offset-4 hover:text-ink hover:underline">
                  {s.name}
                </Link>
              ) : (
                s.name
              )}
            </li>
          ))}
        </ul>
      )}
      <div ref={box} className="relative" style={{ height }}>
        {ready && (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={label}
            tabIndex={0}
            onPointerMove={onPointerMove}
            onPointerLeave={() => setActive(null)}
            onKeyDown={onKeyDown}
            onBlur={() => setActive(null)}
            className="block touch-pan-y"
          >
            <Grid ticks={ticks} y={y} width={width} format={(t) => t.toLocaleString()} />
            {dateLabels(dates, from, to, width).map(({ date, text }) => (
              <text
                key={date}
                x={Math.min(x(date), width)}
                y={height - 6}
                // Centred on its date, unless that would run off the edge.
                textAnchor={x(date) > width - 24 ? "end" : "middle"}
                className="fill-muted text-[0.75rem]"
              >
                {text}
              </text>
            ))}
            {active && <path d={`M${x(active)} ${PAD.top}V${height - PAD.bottom}`} className="stroke-edge" />}

            {series.map((s) => (
              <g key={s.name}>
                {/* Straight lines between sessions. A smoothed curve would
                    dip and bulge through values nobody lifted. */}
                <path
                  d={s.points.map((p, i) => `${i ? "L" : "M"}${x(p.date)} ${y(p.value)}`).join("")}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={s.quiet ? 1.5 : 2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                {s.points.map((p, i) => {
                  // Dots mean "new best" where bests are marked, and just
                  // "where it is now" where they aren't. Never both at once.
                  const marksBests = s.points.some((q) => q.isBest !== undefined);
                  const dotted = marksBests ? p.isBest : i === s.points.length - 1 && !s.quiet;
                  if (!dotted && p.date !== active) return null;
                  return (
                    <circle
                      key={p.date}
                      cx={x(p.date)}
                      cy={y(p.value)}
                      r={s.quiet ? 3 : 4.5}
                      fill={s.color}
                      className="stroke-ground"
                      strokeWidth={2}
                    />
                  );
                })}
              </g>
            ))}
          </svg>
        )}
        {ready && active && (
          <Tooltip x={x(active)} width={width} title={weekdayDate(active)}>
            {series.map((s) => {
              // Lifts are trained on different days, so show where each one
              // stood by then rather than leaving most of them blank.
              const point = s.points.findLast((p) => p.date <= active);
              return (
                point && (
                  <div key={s.name} className="flex items-center gap-2">
                    <span className="h-0.5 w-3 rounded" style={{ background: s.color }} />
                    <span className="tnum">{format(point.value)}</span>
                    {series.length > 1 && <span className="text-muted">{s.name}</span>}
                  </div>
                )
              );
            })}
          </Tooltip>
        )}
      </div>
    </div>
  );
}

/** Weekly totals. `partial` marks the week still in progress. */
export function WeekBars({ weeks, format, height = 220, label }) {
  const [box, width] = useWidth();
  const [active, setActive] = useState(null);

  const ticks = niceTicks(0, Math.max(1, ...weeks.map((w) => w.value)), 3);
  const y = linear([0, ticks.at(-1)], [height - PAD.bottom, PAD.top]);
  const slot = (width - PAD.left - PAD.right) / weeks.length;
  const barWidth = Math.min(24, slot - 4);
  const x = (i) => PAD.left + slot * (i + 0.5);
  const every = Math.ceil((weeks.length * 52) / Math.max(width, 1));

  return (
    <div ref={box} className="relative" style={{ height }}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={label} className="block">
          <Grid
            ticks={ticks}
            y={y}
            width={width}
            format={(t) => (t >= 10_000 ? `${t / 1000}k` : t.toLocaleString())}
          />
          {weeks.map((week, i) => {
            const top = y(week.value);
            const base = height - PAD.bottom;
            const r = Math.min(4, base - top);
            const left = x(i) - barWidth / 2;
            return (
              <g key={week.week}>
                {week.value > 0 && (
                  // Rounded at the top only: the bottom sits on the axis.
                  <path
                    d={`M${left} ${base}V${top + r}q0 ${-r} ${r} ${-r}h${barWidth - 2 * r}q${r} 0 ${r} ${r}V${base}z`}
                    className="fill-work"
                    opacity={week.partial ? 0.45 : i === active ? 1 : 0.88}
                  />
                )}
                {/* Counted from the right, so the newest week is always labelled. */}
                {(weeks.length - 1 - i) % every === 0 && (
                  <text x={x(i)} y={height - 6} textAnchor="middle" className="fill-muted text-[0.75rem]">
                    {shortDate(week.week)}
                  </text>
                )}
                {/* The whole column reacts, not just the painted bar. */}
                <rect
                  x={x(i) - slot / 2}
                  y={0}
                  width={slot}
                  height={height}
                  fill="transparent"
                  onPointerEnter={() => setActive(i)}
                  onPointerLeave={() => setActive(null)}
                />
              </g>
            );
          })}
        </svg>
      )}
      {active !== null && (
        <Tooltip x={x(active)} width={width} title={`Week of ${shortDate(weeks[active].week)}`}>
          <span className="tnum">{format(weeks[active].value)}</span>
          {weeks[active].partial && <span className="text-muted"> so far</span>}
        </Tooltip>
      )}
    </div>
  );
}

/** The shape of a trend, for a table row. The numbers are beside it. */
export function Sparkline({ values, width = 88, height = 24 }) {
  if (values.length < 2) return null;
  const x = linear([0, values.length - 1], [2, width - 3]);
  const y = linear([Math.min(...values), Math.max(...values)], [height - 3, 3]);
  // Flat all the way: draw it through the middle, not along the floor.
  const flat = Math.min(...values) === Math.max(...values);
  const at = (v) => (flat ? height / 2 : y(v));
  return (
    <svg width={width} height={height} aria-hidden="true" className="block">
      <path
        d={values.map((v, i) => `${i ? "L" : "M"}${x(i)} ${at(v)}`).join("")}
        fill="none"
        className="stroke-work"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <circle cx={x(values.length - 1)} cy={at(values.at(-1))} r="2.5" className="fill-work" />
    </svg>
  );
}
