/** Where a workout begins: carry on, start a routine, or start from nothing. */

import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { Page } from "../components/Shell";
import { Button, Dialog, Loading, PageTitle, Problem, Section, buttonClass } from "../components/ui";
import { useLiveWorkout } from "../context/LiveWorkout";
import { api } from "../lib/api";
import { clock } from "../lib/clock";
import { relativeDay } from "../lib/dates";
import { list, plural } from "../lib/format";
import { startSession } from "../lib/session";
import { useApi } from "../lib/useApi";
import { useNow } from "../lib/useNow";

export default function Workout() {
  const navigate = useNavigate();
  const { session, begin } = useLiveWorkout();
  const routines = useApi(() => api.routines(), []);
  const history = useApi(() => api.workouts(60), []);

  const [starting, setStarting] = useState(null); // routine id, or "empty"
  const [conflict, setConflict] = useState(null); // what they tried to start

  async function start(routine) {
    setConflict(null);
    setStarting(routine?.id ?? "empty");
    // Last time's numbers are a help, not a requirement. Without signal the
    // workout still starts, with whatever the routine itself says.
    const ids = [...new Set((routine?.exercises ?? []).map((e) => e.exercise_id))];
    const lastTimes = await api.lastTime(ids).catch(() => []);
    begin(startSession({ id: newId(), now: Date.now(), routine, lastTimes }));
    navigate("/workout/live");
  }

  const tryToStart = (routine) => (session ? setConflict({ routine }) : start(routine));

  return (
    <Page className="!max-w-3xl">
      <PageTitle>Workout</PageTitle>

      {session ? (
        <InProgress session={session} />
      ) : (
        // Quieter once there are routines: those are what most days start with.
        <Button
          size="lg"
          variant={routines.data?.length ? "secondary" : "primary"}
          onClick={() => tryToStart(null)}
          loading={starting === "empty"}
          disabled={starting !== null}
        >
          Start an empty workout
        </Button>
      )}

      <Section
        className="mt-12"
        title="Your routines"
        aside={
          routines.data?.length > 0 && (
            <Link to="/workout/routines/new" className="text-ink underline decoration-edge underline-offset-4 hover:decoration-ink">
              New routine
            </Link>
          )
        }
      >
        {!routines.data ? (
          routines.error ? (
            <Problem error={routines.error} onRetry={routines.refresh} />
          ) : (
            <Loading />
          )
        ) : routines.data.length ? (
          <ul>
            {routines.data.map((routine) => (
              <li key={routine.id} className="flex items-center gap-5 border-b border-rule py-5">
                <div className="min-w-0 flex-1">
                  <h3 className="text-xl">
                    <Link to={`/workout/routines/${routine.id}`} className="decoration-edge underline-offset-4 hover:underline">
                      {routine.name}
                    </Link>
                  </h3>
                  <p className="mt-1 line-clamp-2 text-sm text-muted">
                    {list(routine.exercises.map((e) => e.exercise_name))}
                  </p>
                  <p className="mt-1 text-sm text-muted">
                    {routine.last_performed_on
                      ? `Last done ${relativeDay(routine.last_performed_on)}`
                      : "Not done yet"}
                    <span className="ml-4">
                      <Link to={`/workout/routines/${routine.id}`} className="underline decoration-edge underline-offset-4 hover:text-ink">
                        Edit
                      </Link>
                    </span>
                  </p>
                </div>
                <Button
                  size="lg"
                  variant={session ? "secondary" : "primary"}
                  onClick={() => tryToStart(routine)}
                  loading={starting === routine.id}
                  disabled={starting !== null}
                  aria-label={`Start ${routine.name}`}
                >
                  Start
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="py-5">
            <p className="mb-5 max-w-prose text-muted">
              A routine is a workout you repeat, like Push or Legs. Set it up once, then start it when you
              walk into the gym.
            </p>
            <Link to="/workout/routines/new" className={buttonClass("secondary")}>
              Make a routine
            </Link>
          </div>
        )}
      </Section>

      {routines.data && history.data && (
        <FromHistory routines={routines.data} workouts={history.data} />
      )}

      <p className="mt-10 text-sm text-muted">
        Forgot to log one?{" "}
        <Link to="/log" className="text-ink underline decoration-edge underline-offset-4 hover:decoration-ink">
          Add a past workout
        </Link>
      </p>

      {conflict && (
        <Dialog title={`${session?.title || "Your workout"} is still going`} onClose={() => setConflict(null)}>
          <p className="mb-6 text-muted">
            Starting {conflict.routine?.name ?? "another one"} throws away what you have so far.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button size="lg" onClick={() => navigate("/workout/live")}>
              Carry on with it
            </Button>
            <Button size="lg" variant="danger" onClick={() => start(conflict.routine)}>
              Throw it away and start
            </Button>
          </div>
        </Dialog>
      )}
    </Page>
  );
}

/** crypto.randomUUID() only exists on HTTPS pages, and testing from a phone
    on the home network isn't one. getRandomValues works everywhere. */
function newId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const hex = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`;
}

function InProgress({ session }) {
  const now = useNow();
  return (
    <div className="flex flex-wrap items-center justify-between gap-5 rounded-2xl bg-raised p-5">
      <div>
        <p className="text-xl">{session.title || "Workout"} in progress</p>
        <p className="tnum mt-0.5 text-muted">{clock((now - session.startedAt) / 1000)}</p>
      </div>
      <Link to="/workout/live" className={buttonClass("primary", "lg")}>
        Carry on
      </Link>
    </div>
  );
}

/**
 * Workouts they already repeat, by title, that aren't routines yet. For
 * someone arriving with a Hevy history this is most of the set-up done.
 */
function FromHistory({ routines, workouts }) {
  const known = new Set(routines.map((r) => r.name.toLowerCase()));
  const byTitle = new Map();
  for (const w of workouts) {
    const name = w.title?.trim().toLowerCase();
    if (!name || known.has(name)) continue;
    // Newest first, so the one kept is the latest version of that workout.
    if (!byTitle.has(name)) byTitle.set(name, { ...w, times: 0 });
    byTitle.get(name).times += 1;
  }
  const repeated = [...byTitle.values()].sort((a, b) => b.times - a.times).slice(0, 5);
  if (!repeated.length) return null;

  return (
    <Section title="From your history" className="mt-12">
      <ul>
        {repeated.map((w) => (
          <li key={w.id} className="flex items-center justify-between gap-5 border-b border-rule py-4">
            <div className="min-w-0">
              <h3 className="truncate">{w.title}</h3>
              <p className="text-sm text-muted">
                {`Done ${plural(w.times, "time")} lately, last ${relativeDay(w.performed_on)}`}
              </p>
            </div>
            <Link to={`/workout/routines/new?from=${w.id}`} className={buttonClass("secondary", "sm")}>
              Make a routine
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}
