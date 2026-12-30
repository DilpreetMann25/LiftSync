/**
 * One day: what was lifted, what was eaten, and what the coach makes of it.
 *
 * The day lives in the address (/?day=2026-12-28), so the back button and
 * a shared link both work. No day in the address means today.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import AskBar from "../components/AskBar";
import DayStrip from "../components/DayStrip";
import Fuel from "../components/Fuel";
import { Page } from "../components/Shell";
import Stalled from "../components/Stalled";
import Training from "../components/Training";
import { Loading, Problem, Section, buttonClass } from "../components/ui";
import { useUnits } from "../context/useUnits";
import { api } from "../lib/api";
import { coachNote } from "../lib/coachNote";
import { daysBetween, isISODate, longDate, relativeDay, todayISO, weekdayDate } from "../lib/dates";
import { capitalise } from "../lib/format";
import { useApi, useSettled } from "../lib/useApi";

const RECENT_DAYS = 7;

export default function Today() {
  const units = useUnits();
  const today = todayISO();
  const [params, setParams] = useSearchParams();

  const asked = params.get("day");
  const day = isISODate(asked) && asked < today ? asked : today;
  const settledDay = useSettled(day);

  // `replace`, so dragging across fifty days does not leave fifty entries
  // in the back button's history.
  const selectDay = useCallback(
    (next) => setParams(next === today ? {} : { day: next }, { replace: true }),
    [setParams, today]
  );

  const history = useApi(() => api.workouts(200), []);
  const plateaus = useApi(() => api.plateaus(), []);
  const foods = useApi(() => api.foods(), []);
  const nutrition = useApi(() => api.nutritionDay(settledDay), [settledDay]);
  const bodyweight = useApi(() => api.bodyweight(settledDay), [settledDay]);

  // The day's workouts or, on a rest day, the most recent one before it.
  // The list arrives newest first.
  const { shownDate, ids } = useMemo(() => {
    const latest = history.data?.find((w) => w.performed_on <= settledDay);
    return {
      shownDate: latest?.performed_on,
      ids: (history.data ?? []).filter((w) => w.performed_on === latest?.performed_on).map((w) => w.id),
    };
  }, [history.data, settledDay]);

  const sessions = useApi(() => Promise.all(ids.map((id) => api.workout(id))), [ids.join()], {
    skip: !ids.length,
  });

  // Workouts and food arrive separately. Drawing each as it lands would show
  // Tuesday's title over Monday's sets for a moment, so the finished view is
  // only swapped in once every piece belongs to the same day.
  const sessionsMatch = !shownDate || sessions.data?.[0]?.performed_on === shownDate;
  const foodSettled = nutrition.data?.date === settledDay || nutrition.error;
  const complete = Boolean(history.data && sessionsMatch && foodSettled);

  const [view, setView] = useState(null);
  useEffect(() => {
    if (!complete) return;
    const isToday = settledDay === today;
    const trained = shownDate === settledDay;
    const workouts = shownDate ? sessions.data : [];
    // A stuck lift is news this week, not on a day from last month.
    const stuck = daysBetween(settledDay, today) < RECENT_DAYS ? plateaus.data : null;
    setView({
      day: settledDay,
      isToday,
      trained,
      shownDate,
      workouts,
      stuck,
      note: coachNote({
        isToday,
        workouts: trained ? workouts : [],
        nutrition: nutrition.error ? null : nutrition.data,
        plateaus: stuck,
      }),
    });
  }, [complete, settledDay, today, shownDate, sessions.data, nutrition.data, nutrition.error, plateaus.data]);

  const changing = view !== null && view.day !== day;

  return (
    <>
      <Page className="flex-1 !pb-12">
        <div className="grid gap-x-16 gap-y-14 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)] xl:gap-x-24">
          <div>
            <h1 className="display text-[2.5rem] sm:text-[3.75rem]">{longDate(day)}</h1>
            <p className="mt-3 text-muted">{capitalise(relativeDay(day, today))}</p>

            <div className={`transition-opacity ${changing ? "opacity-50" : ""}`}>
              <div className="mt-7 min-h-[4rem]">
                {view?.note && (
                  <>
                    <h2 className="mb-1 text-sm text-muted">Coach</h2>
                    <p className="voice max-w-[36rem]">{view.note}</p>
                  </>
                )}
              </div>

              <div className="mt-9 space-y-12">
                <TrainingColumn history={history} sessions={sessions} view={view} units={units} />
                <Stalled plateaus={view?.stuck} units={units} />
              </div>
            </div>
          </div>

          <div className={`transition-opacity lg:pt-3 ${changing ? "opacity-50" : ""}`}>
            <Fuel
              day={settledDay}
              today={today}
              nutrition={nutrition}
              bodyweight={bodyweight}
              foods={foods}
              units={units}
              onSelect={selectDay}
            />
          </div>
        </div>
      </Page>

      {/* Pinned to the bottom of the window. The bar floats over the page, so
          the gap around it must let clicks through. */}
      <div className="pointer-events-none sticky bottom-0 z-20">
        <div className="px-3 pb-3">
          <AskBar
            day={settledDay}
            today={today}
            foods={foods.data}
            units={units}
            onFood={nutrition.setData}
            onBodyweight={bodyweight.refresh}
          />
        </div>
        <div className="pointer-events-auto">
          <DayStrip
            workouts={history.data}
            selected={day}
            today={today}
            onSelect={selectDay}
            units={units}
          />
        </div>
      </div>
    </>
  );
}

function TrainingColumn({ history, sessions, view, units }) {
  const failed = [history, sessions].find((request) => request.error);
  if (failed) {
    return (
      <Section title="Training">
        <Problem error={failed.error} onRetry={failed.refresh} />
      </Section>
    );
  }

  if (!view) {
    return (
      <Section title="Training">
        <Loading />
      </Section>
    );
  }

  const { day, isToday, trained, shownDate, workouts } = view;

  if (!shownDate) {
    const isNew = !history.data.length;
    return (
      <Section title="Training">
        <p className="mt-5 max-w-prose text-muted">
          {isNew
            ? "No workouts yet. Bring your history over from Hevy, or start your first one here."
            : "Nothing logged on or before this day."}
        </p>
        {isNew && (
          <div className="mt-5 flex flex-wrap gap-3">
            <Link to="/hevy" className={buttonClass()}>
              Connect Hevy
            </Link>
            <Link to="/workout" className={buttonClass("secondary")}>
              Start a workout
            </Link>
          </div>
        )}
      </Section>
    );
  }

  const heading = trained
    ? "Training"
    : isToday
      ? `Last session, ${relativeDay(shownDate, day)}`
      : `Session before, ${weekdayDate(shownDate)}`;

  // Today's training is started and done live. A past day's can only be
  // written down.
  const logButton = isToday ? (
    <Link to="/workout" className={buttonClass(trained ? "secondary" : "primary")}>
      {trained ? "Start another workout" : "Start a workout"}
    </Link>
  ) : (
    <Link to={`/log?day=${day}`} className={buttonClass("secondary", "sm")}>
      {trained ? "Add another workout" : "Add a workout"}
    </Link>
  );

  return (
    <div>
      {/* First when there is nothing for this day yet, because then it is the
          thing to do. Underneath once there is. */}
      {!trained && <div className="mb-9">{logButton}</div>}
      <div className="space-y-12">
        {workouts.map((workout) => (
          <Training
            key={workout.id}
            workout={workout}
            heading={heading}
            units={units}
            onDeleted={history.refresh}
          />
        ))}
      </div>
      {trained && <div className="mt-7">{logButton}</div>}
    </div>
  );
}
