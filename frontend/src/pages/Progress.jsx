/**
 * Is it working? Every lift over time, or one lift in detail.
 *
 * Both live at /progress; ?exercise=3 picks a lift. That keeps a chart
 * linkable, which is what "See the trend" on Today relies on.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { LineChart, Sparkline, WeekBars } from "../components/charts";
import { Page } from "../components/Shell";
import Stalled from "../components/Stalled";
import { Loading, Problem, Section, Segmented, buttonClass, fieldClass } from "../components/ui";
import { useUnits } from "../context/useUnits";
import { api } from "../lib/api";
import { relativeDay, shortDate, todayISO, weekdayDate } from "../lib/dates";
import { muscleLabel, plain, plural, signed, whole } from "../lib/format";
import { METRICS, liftKind, markBests, weeklyVolume } from "../lib/training";
import { useApi } from "../lib/useApi";

const WINDOWS = [
  { value: 4, label: "4 wk" },
  { value: 12, label: "12 wk" },
  { value: 26, label: "6 mo" },
  { value: 52, label: "1 yr" },
];
const IN_WORDS = { 4: "4 weeks", 12: "12 weeks", 26: "6 months", 52: "a year" };

const LINE_COLORS = ["var(--color-line-1)", "var(--color-line-2)", "var(--color-line-3)"];

export default function Progress() {
  const [params] = useSearchParams();
  const [weeks, setWeeks] = useState(12);
  const exerciseId = Number(params.get("exercise")) || null;

  // The lift last opened, so going back lands on its row instead of at the
  // top of what can be a very long list.
  const lastOpened = useRef(null);
  useEffect(() => {
    if (!exerciseId) return;
    lastOpened.current = exerciseId;
    // Opening a lift changes only the end of the address, so the page would
    // otherwise stay scrolled to wherever the list was.
    window.scrollTo(0, 0);
  }, [exerciseId]);

  const picker = <Segmented label="Time range" options={WINDOWS} value={weeks} onChange={setWeeks} />;

  return (
    <Page>
      {exerciseId ? (
        // key: moving to another lift starts clean, so one lift's numbers can
        // never sit under another lift's name while loading.
        <OneLift key={exerciseId} id={exerciseId} weeks={weeks} picker={picker} />
      ) : (
        <AllLifts weeks={weeks} picker={picker} returnTo={lastOpened} />
      )}
    </Page>
  );
}

/** Title on the left, time range on the right. */
function Header({ title, picker, children }) {
  return (
    <div className="mb-10 flex flex-wrap items-end justify-between gap-x-8 gap-y-5">
      <div className="min-w-0">
        {children}
        <h1 className="display text-[2.5rem] sm:text-[3.5rem]">{title}</h1>
      </div>
      {picker}
    </div>
  );
}

// ---------------------------------------------------------------
// Every lift
// ---------------------------------------------------------------
function AllLifts({ weeks, picker, returnTo }) {
  const units = useUnits();
  const lifts = useApi(() => api.lifts(weeks), [weeks]);
  const plateaus = useApi(() => api.plateaus(), []);

  // Waits for the stuck lifts too: they sit above the table, and arriving
  // late they would push the row back out of view.
  const settled = lifts.data !== null && !plateaus.loading;
  useEffect(() => {
    if (!settled || !returnTo.current) return;
    document.getElementById(`lift-${returnTo.current}`)?.scrollIntoView({ block: "center" });
    returnTo.current = null;
  }, [settled, returnTo]);

  const rows = useMemo(
    () =>
      (lifts.data ?? [])
        .map((lift) => {
          const kind = liftKind(lift.points);
          const metric = METRICS[kind];
          const convert = metric.isWeight ? units.fromKg : (n) => n;
          return { ...lift, kind, metric, values: lift.points.map((p) => convert(metric.value(p))) };
        })
        .sort((a, b) => b.points.length - a.points.length),
    [lifts.data, units]
  );

  // The three main lifts. Barbell compounds first, because those are what
  // people mean by "how strong am I", then whatever is trained most. More
  // than three lines is a tangle, and the table below has everything.
  const headline = useMemo(() => {
    const rank = (r) => (r.category === "compound" ? (r.equipment === "barbell" ? 2 : 1) : 0);
    return rows
      .filter((r) => r.kind === "loaded" && r.points.length > 1)
      .sort(
        (a, b) =>
          rank(b) - rank(a) ||
          b.points.length - a.points.length ||
          b.values.at(-1) - a.values.at(-1)
      )
      .slice(0, 3)
      .sort((a, b) => b.values.at(-1) - a.values.at(-1))
      .map((lift, i) => ({
        name: lift.exercise_name,
        to: `/progress?exercise=${lift.exercise_id}`,
        color: LINE_COLORS[i],
        points: lift.points.map((p, j) => ({ date: p.performed_on, value: lift.values[j] })),
      }));
  }, [rows]);

  return (
    <>
      <Header title="Progress" picker={picker} />

      {!lifts.data ? (
        lifts.error ? (
          <Problem error={lifts.error} onRetry={lifts.refresh} />
        ) : (
          <Loading />
        )
      ) : !rows.length ? (
        <div>
          <p className="mb-5 max-w-prose text-muted">
            {`Nothing trained in the last ${IN_WORDS[weeks]}. Pick a longer range, or add some training.`}
          </p>
          <div className="flex flex-wrap gap-3">
            <Link to="/hevy" className={buttonClass()}>
              Sync from Hevy
            </Link>
            <Link to="/workout" className={buttonClass("secondary")}>
              Start a workout
            </Link>
          </div>
        </div>
      ) : (
        <div className={`space-y-14 transition-opacity ${lifts.loading ? "opacity-50" : ""}`}>
          {lifts.error && <Problem error={lifts.error} onRetry={lifts.refresh} />}
          {headline.length > 0 && (
            <Section title="Strength" aside={`Estimated 1RM, ${units.unit}`}>
              <div className="mt-6">
                <LineChart
                  series={headline}
                  format={(v) => `${plain(v)} ${units.unit}`}
                  label={`Estimated one-rep max over the last ${IN_WORDS[weeks]} for ${headline.map((s) => s.name).join(", ")}. The same numbers are in the table of lifts.`}
                />
              </div>
            </Section>
          )}

          {plateaus.error ? (
            <Section title="Stuck lifts">
              <Problem error={plateaus.error} onRetry={plateaus.refresh} />
            </Section>
          ) : (
            <Stalled plateaus={plateaus.data} units={units} />
          )}

          <LiftTable rows={rows} units={units} />

          <div className="grid gap-x-16 gap-y-14 lg:grid-cols-[1.5fr_1fr]">
            <WeeklyVolume weeks={weeks} units={units} />
            <Muscles units={units} />
          </div>
        </div>
      )}
    </>
  );
}

function LiftTable({ rows, units }) {
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const shown = rows.filter((r) => r.exercise_name.toLowerCase().includes(search.trim().toLowerCase()));
  const cell = "border-b border-rule py-3 align-middle";

  return (
    <Section title="Every lift" aside={plural(rows.length, "lift")}>
      {/* A handful fits on screen; a real Hevy library does not. */}
      {rows.length > 15 && (
        <input
          className={`${fieldClass} mt-4 sm:max-w-xs`}
          placeholder="Find a lift"
          aria-label="Find a lift"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      )}
      <table className="mt-2 w-full text-[0.9375rem]">
        <thead>
          <tr className="text-left text-[0.8125rem] text-muted">
            <th className={`${cell} font-normal`}>Lift</th>
            <th className={`${cell} hidden font-normal sm:table-cell`}>Trend</th>
            <th className={`${cell} text-right font-normal`}>Now</th>
            <th className={`${cell} text-right font-normal`}>Change</th>
            <th className={`${cell} hidden text-right font-normal md:table-cell`}>Sessions</th>
            <th className={`${cell} hidden text-right font-normal md:table-cell`}>Last trained</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((lift) => {
            const now = lift.values.at(-1);
            const unit = lift.kind === "bodyweight" ? "reps" : lift.kind === "assisted" ? `${units.unit} help` : units.unit;
            return (
              // The whole row is clickable, through the row itself. Stretching
              // the link over it with CSS looks simpler, but Safari ignores
              // "position: relative" on table rows, so every link ended up
              // stretched over the page instead.
              <tr
                key={lift.exercise_id}
                id={`lift-${lift.exercise_id}`}
                onClick={() => navigate(`/progress?exercise=${lift.exercise_id}`)}
                className="cursor-pointer transition-colors hover:bg-raised"
              >
                <td className={cell}>
                  {/* Still a real link: it is what the keyboard reaches, and
                      what opens in a new tab. It handles its own clicks, so
                      they must not reach the row as well. */}
                  <Link
                    to={`/progress?exercise=${lift.exercise_id}`}
                    onClick={(event) => event.stopPropagation()}
                    className="decoration-edge underline-offset-4 hover:underline"
                  >
                    {lift.exercise_name}
                  </Link>
                </td>
                <td className={`${cell} hidden sm:table-cell`}>
                  <Sparkline values={lift.values} />
                </td>
                <td className={`${cell} tnum whitespace-nowrap pl-3 text-right`}>
                  {plain(now)} <span className="text-muted">{unit}</span>
                </td>
                <td className={`${cell} tnum pl-3 text-right`}>
                  {lift.values.length > 1 ? signed(now - lift.values[0]) : ""}
                </td>
                <td className={`${cell} tnum hidden text-right text-muted md:table-cell`}>{lift.points.length}</td>
                <td className={`${cell} hidden text-right text-muted md:table-cell`}>
                  {relativeDay(lift.points.at(-1).performed_on)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!shown.length && <p className="py-5 text-muted">No lift by that name in this range.</p>}
    </Section>
  );
}

function WeeklyVolume({ weeks, units }) {
  const workouts = useApi(() => api.workouts(200), []);
  // Fewer than 8 bars is not a trend; more than 26 are too thin to read.
  const count = Math.min(Math.max(weeks, 8), 26);
  const bars = useMemo(
    () =>
      weeklyVolume(workouts.data ?? [], count, todayISO()).map((w) => ({
        ...w,
        value: units.fromKg(w.volume),
      })),
    [workouts.data, count, units]
  );

  return (
    <Section title="Total lifted each week" aside={units.unit}>
      {workouts.error ? (
        <Problem error={workouts.error} onRetry={workouts.refresh} />
      ) : !workouts.data ? (
        <Loading />
      ) : (
        <div className="mt-6">
          <WeekBars
            weeks={bars}
            format={(v) => `${whole(v)} ${units.unit}`}
            label={`Total weight lifted in each of the last ${count} weeks. Last full week: ${whole(bars.at(-2).value)} ${units.unit}.`}
          />
          <p className="mt-2 text-sm text-muted">The paler bar is this week so far.</p>
        </div>
      )}
    </Section>
  );
}

function Muscles({ units }) {
  const volume = useApi(() => api.muscleVolume(1), []);
  const rows = [...(volume.data ?? [])].sort((a, b) => b.weighted_volume - a.weighted_volume);

  return (
    <Section title="Muscles worked last week" aside={units.unit}>
      {volume.error ? (
        <Problem error={volume.error} onRetry={volume.refresh} />
      ) : !volume.data ? (
        <Loading />
      ) : !rows.length ? (
        <p className="mt-5 text-muted">No training last week.</p>
      ) : (
        <>
          <ul className="mt-5 space-y-3">
            {rows.slice(0, 8).map((row) => (
              <li key={row.muscle_group} className="grid grid-cols-[6.5rem_1fr_3.5rem] items-center gap-3 text-sm">
                <span>{muscleLabel(row.muscle_group)}</span>
                <span className="h-2">
                  <span
                    className="block h-full rounded-r bg-work"
                    style={{ width: `${(row.weighted_volume / rows[0].weighted_volume) * 100}%` }}
                  />
                </span>
                <span className="tnum text-right text-muted">{whole(units.fromKg(row.weighted_volume))}</span>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-sm text-muted">
            One lift counts toward every muscle it trains, so these add up to more than the week's total.
          </p>
        </>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------
// One lift
// ---------------------------------------------------------------
const TITLES = {
  loaded: "Estimated 1RM each session",
  bodyweight: "Most reps in one set, each session",
  assisted: "Help from the machine each session. Lower is stronger.",
};

function OneLift({ id, weeks, picker }) {
  const units = useUnits();
  const exercises = useApi(() => api.exercises(), []);
  const progression = useApi(() => api.progression(id, weeks), [weeks]);

  const name = exercises.data?.find((e) => e.id === id)?.name;
  const kind = liftKind(progression.data ?? []);
  const metric = METRICS[kind];

  // Bests are marked in kilograms, before converting. Rounding to pounds
  // first could turn a tie into a record.
  const { rows, show, unit } = useMemo(() => {
    const convert = metric.isWeight ? units.fromKg : (n) => n;
    const unit = metric.isWeight ? units.unit : "reps";
    return {
      unit,
      show: (n) => `${plain(n)} ${unit}`,
      rows: markBests(progression.data ?? [], metric).map((p) => ({
        ...p,
        value: convert(p.value),
        bestSoFar: convert(p.bestSoFar),
        average: units.fromKg(p.rolling_e1rm),
      })),
    };
  }, [progression.data, metric, units]);

  const series = useMemo(() => {
    const main = {
      name: metric.label,
      color: "var(--color-line-1)",
      points: rows.map((r) => ({ date: r.performed_on, value: r.value, isBest: r.isBest })),
    };
    if (kind !== "loaded" || rows.length < 4) return [main];
    // The average is the signal, the sessions are the noise around it.
    // Listed first so it is drawn underneath.
    return [
      {
        name: "3-session average",
        color: "var(--color-muted)",
        quiet: true,
        points: rows.map((r) => ({ date: r.performed_on, value: r.average })),
      },
      main,
    ];
  }, [rows, metric, kind]);

  const last = rows.at(-1);
  // First session that reached the best, not the latest one that matched it.
  const best = rows.find((r) => r.value === last?.bestSoFar);
  // The API answers 404 for "none in this window", which is not a failure.
  const nothing = progression.error?.status === 404;

  return (
    <>
      <Header title={name ?? " "} picker={picker}>
        <Link to="/progress" className={`${buttonClass("secondary")} mb-6`}>
          <svg viewBox="0 0 12 12" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <path d="M7.5 2 3.5 6l4 4" />
          </svg>
          Back to all lifts
        </Link>
      </Header>

      {nothing ? (
        <p className="text-muted">{`Not trained in the last ${IN_WORDS[weeks]}. Try a longer range.`}</p>
      ) : progression.error ? (
        <Problem error={progression.error} onRetry={progression.refresh} />
      ) : !last ? (
        <Loading />
      ) : (
        <div className={`space-y-14 transition-opacity ${progression.loading ? "opacity-50" : ""}`}>
          <dl className="flex flex-wrap gap-x-14 gap-y-6">
            <Figure label="Now" value={plain(last.value)} unit={unit} />
            <Figure label={`Over ${IN_WORDS[weeks]}`} value={signed(last.value - rows[0].value)} unit={unit} />
            <Figure label={`Best, set ${shortDate(best.performed_on)}`} value={plain(best.value)} unit={unit} />
            <Figure label="Sessions" value={rows.length} />
          </dl>

          <Section title={TITLES[kind]} aside={rows.some((r) => r.isBest) ? "Dots mark a new best" : null}>
            <div className="mt-6">
              <LineChart
                series={series}
                format={show}
                label={`${metric.label} for ${name}. The same numbers are in the table below.`}
              />
            </div>
          </Section>

          <SessionTable rows={rows} kind={kind} units={units} />
        </div>
      )}
    </>
  );
}

function Figure({ label, value, unit }) {
  return (
    <div>
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="mt-1.5 flex items-baseline gap-1.5">
        <span className="figure text-[2.5rem]">{value}</span>
        {unit && <span className="text-muted">{unit}</span>}
      </dd>
    </div>
  );
}

function SessionTable({ rows, kind, units }) {
  const cell = "border-b border-rule py-3";
  const right = `${cell} tnum pl-3 text-right`;

  const columns = {
    loaded: [
      ["Heaviest set", (r) => units.weight(r.top_weight)],
      ["Est. 1RM", (r) => plain(r.value)],
      ["Change", (r) => (r.change === null ? "" : signed(r.change))],
      ["Volume", (r) => whole(units.fromKg(r.session_volume)), "hidden sm:table-cell"],
    ],
    bodyweight: [
      ["Most reps", (r) => r.top_reps],
      ["Change", (r) => (r.change === null ? "" : signed(r.change))],
    ],
    assisted: [
      ["Help", (r) => units.weight(r.assistance)],
      ["Most reps", (r) => r.top_reps],
      ["Change", (r) => (r.change === null ? "" : signed(r.change))],
    ],
  }[kind];

  const withChange = rows.map((row, i) => ({ ...row, change: i ? row.value - rows[i - 1].value : null }));

  return (
    <Section title="Sessions" aside="Warm-ups left out">
      <table className="w-full text-[0.9375rem]">
        <thead>
          <tr className="text-[0.8125rem] text-muted">
            <th className={`${cell} text-left font-normal`}>Day</th>
            {columns.map(([title, , extra = ""]) => (
              <th key={title} className={`${right} font-normal ${extra}`}>
                {title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {withChange.reverse().map((row) => (
            <tr key={row.performed_on} className="transition-colors hover:bg-raised">
              <td className={cell}>
                <Link to={`/?day=${row.performed_on}`} className="decoration-edge underline-offset-4 hover:underline">
                  {weekdayDate(row.performed_on)}
                </Link>
                {row.isBest && <span className="ml-3 text-sm text-work">New best</span>}
              </td>
              {columns.map(([title, read, extra = ""]) => (
                <td key={title} className={`${right} ${extra}`}>
                  {read(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  );
}
