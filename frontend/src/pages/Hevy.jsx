/**
 * Hevy sync: connect an API key, pull workouts in, see what changed.
 *
 * Three rules shaped this screen:
 *
 *   1. The API key only travels one way. It is typed here, sent once,
 *      and dropped from memory. The server never sends it back, so
 *      there is no "show key" button to build.
 *   2. The time zone is settled BEFORE the first sync. Hevy reports
 *      UTC, so an 11pm session in Vancouver would land on tomorrow.
 *      Later syncs skip unchanged workouts, so a wrong date would stay
 *      wrong.
 *   3. A sync says exactly what it did. "Done" is not enough when the
 *      button can also remove workouts.
 */

import { useState } from "react";
import { Link } from "react-router";
import { Page } from "../components/Shell";
import {
  Button,
  Field,
  Loading,
  PageTitle,
  Problem,
  Section,
  Select,
  Spinner,
  TextButton,
  buttonClass,
} from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { api } from "../lib/api";
import { dateTime, list, muscleLabel, plural } from "../lib/format";
import { useApi } from "../lib/useApi";

const DETECTED_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** Every zone the browser knows, plus the ones we need to be there. */
function timeZoneOptions(current) {
  // Optional call: older browsers lack supportedValuesOf, and there the
  // detected zone alone is still enough to connect.
  const known = Intl.supportedValuesOf?.("timeZone") ?? [];
  return [...new Set(["UTC", DETECTED_ZONE, current, ...known])].sort();
}

export default function Hevy() {
  const { user, updateProfile } = useAuth();

  // One value instead of three booleans. "connecting", "syncing" and
  // "disconnecting" can never be true together, and this makes that
  // impossible to get wrong.
  const [phase, setPhase] = useState(null);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);

  const status = useApi(() => api.hevyStatus(), []);
  const connected = status.data?.connected ?? false;
  const review = useApi(() => api.hevyReview(), [connected], { skip: !connected });

  async function sync() {
    setError(null);
    setResult(null);
    setPhase("syncing");
    try {
      setResult(await api.syncHevy());
    } catch (err) {
      setError(err);
    } finally {
      setPhase(null);
      // Refresh after a failure too: the server records failed runs.
      status.refresh();
      review.refresh();
    }
  }

  async function connect(apiKey, timezone) {
    setError(null);
    setPhase("connecting");
    try {
      if (timezone !== user.timezone) await updateProfile({ timezone });
      status.setData(await api.connectHevy(apiKey));
    } catch (err) {
      setError(err);
      setPhase(null);
      return;
    }
    // Nobody connects Hevy without wanting their workouts, so the first
    // sync does not need its own click.
    await sync();
  }

  async function disconnect(deleteImported) {
    setError(null);
    setPhase("disconnecting");
    try {
      await api.disconnectHevy(deleteImported);
      setResult(null);
      status.setData({ connected: false });
    } catch (err) {
      setError(err);
    } finally {
      setPhase(null);
    }
  }

  return (
    <Page className="!max-w-3xl">
      <PageTitle note="Train in Hevy, look back here. Each sync makes LiftSync match your Hevy history.">
        Hevy sync
      </PageTitle>

      {error && <Problem error={error} className="mb-8" />}

      {/* Checked against data, not `loading`: a background refresh also sets
          loading, and blanking the page after every sync would flicker. */}
      {!status.data ? (
        status.error ? (
          <Problem error={status.error} onRetry={status.refresh} />
        ) : (
          <Loading />
        )
      ) : connected ? (
        <div className="space-y-12">
          <Connection
            status={status.data}
            timezone={user.timezone}
            syncing={phase === "syncing"}
            busy={phase !== null}
            onSync={sync}
            hideRun={error !== null}
          />
          {result && <Result run={result} />}
          {review.data?.length > 0 && <Review items={review.data} />}
          <Disconnect
            onDisconnect={disconnect}
            loading={phase === "disconnecting"}
            disabled={phase !== null}
          />
        </div>
      ) : (
        <Connect savedZone={user.timezone} onConnect={connect} loading={phase === "connecting"} />
      )}
    </Page>
  );
}

function Connect({ savedZone, onConnect, loading }) {
  const [apiKey, setApiKey] = useState("");
  // UTC is the database default, so it almost always means "never set".
  const [timezone, setTimezone] = useState(
    savedZone && savedZone !== "UTC" ? savedZone : DETECTED_ZONE
  );

  function submit(event) {
    event.preventDefault(); // stop the browser reloading the page
    onConnect(apiKey.trim(), timezone);
  }

  return (
    <form onSubmit={submit} className="max-w-xl space-y-5">
      <Field
        label="Hevy API key"
        type="password"
        // Not "off", which browsers ignore on password fields. With autofill
        // on, a saved LiftSync password could land here and be sent to Hevy
        // as if it were an API key.
        autoComplete="new-password"
        value={apiKey}
        onChange={(e) => setApiKey(e.target.value)}
        hint="Stored encrypted and never shown again. Hevy only gives keys to Pro members."
        required
      />
      <div>
        <Select label="Time zone" value={timezone} onChange={(e) => setTimezone(e.target.value)}>
          {timeZoneOptions(timezone).map((zone) => (
            <option key={zone} value={zone}>
              {zone.replaceAll("_", " ")}
            </option>
          ))}
        </Select>
        <p className="mt-1.5 text-[0.8125rem] text-muted">Puts late-night sessions on the right day.</p>
      </div>
      <div className="flex flex-wrap items-center gap-3 pt-1">
        {/* 8 is the shortest key the API accepts. */}
        <Button type="submit" size="lg" loading={loading} disabled={apiKey.trim().length < 8}>
          {loading ? "Checking the key" : "Connect and import"}
        </Button>
        <a
          href="https://hevy.com/settings?developer"
          target="_blank"
          rel="noreferrer"
          className={buttonClass("secondary", "lg")}
        >
          Get a key from Hevy
        </a>
      </div>
    </form>
  );
}

function Connection({ status, timezone, syncing, busy, onSync, hideRun }) {
  const run = status.last_run;
  const rows = [
    ["Last synced", dateTime(status.last_synced_at)],
    ["Connected", dateTime(status.connected_at)],
    ["Time zone", timezone.replaceAll("_", " ")],
  ];

  return (
    <Section title="Connection">
      <dl>
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-4 border-b border-rule py-3">
            <dt className="text-muted">{label}</dt>
            <dd className="tnum text-right">{value}</dd>
          </div>
        ))}
      </dl>

      {/* Only a failure from an earlier visit. "Last synced" already covers a
          success, and a fresh failure is at the top of the page. */}
      {run && run.status !== "succeeded" && !hideRun && !syncing && (
        <p className="mt-4 text-sm text-alert">
          {run.status === "failed"
            ? `The last try, ${dateTime(run.started_at)}, failed and changed nothing.`
            : `A sync started ${dateTime(run.started_at)} and hasn't finished.`}
        </p>
      )}

      <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3">
        <Button size="lg" onClick={onSync} disabled={busy}>
          {syncing && <Spinner />}
          {syncing ? "Syncing" : "Sync now"}
        </Button>
        <p className="min-w-0 flex-1 basis-64 text-sm text-muted" role="status">
          {syncing
            ? `${
                status.workouts_in_hevy
                  ? `Reading ${plural(status.workouts_in_hevy, "workout")}.`
                  : "Reading your history."
              } The first sync is the slowest. If it fails partway, nothing is saved.`
            : "Changes and deletions in Hevy carry over. Workouts logged by hand here are never touched."}
        </p>
      </div>
    </Section>
  );
}

function Result({ run }) {
  const changed = run.workouts_created + run.workouts_updated + run.workouts_deleted;
  const counts = [
    ["New", run.workouts_created],
    ["Updated", run.workouts_updated],
    ["Removed", run.workouts_deleted],
    ["Unchanged", run.workouts_unchanged],
  ];

  // Skipped data is said out loud. Otherwise a missing cardio session looks
  // like a bug in the import.
  const notes = [
    run.exercises_created > 0 && `${plural(run.exercises_created, "exercise")} added to your list.`,
    run.sets_skipped > 0 &&
      `${plural(run.sets_skipped, "set")} skipped: cardio, timed and distance work has no weight and reps to store.`,
    run.workouts_skipped > 0 && `${plural(run.workouts_skipped, "workout")} skipped for the same reason.`,
  ].filter(Boolean);

  return (
    <Section
      title={changed ? "Sync finished" : "Already up to date"}
      aside={
        <Link to="/" className="underline decoration-edge underline-offset-4 hover:text-ink">
          Go to today
        </Link>
      }
    >
      <dl className="mt-5 flex flex-wrap gap-x-12 gap-y-5">
        {counts.map(([label, value]) => (
          <div key={label}>
            <dt className="text-sm text-muted">{label}</dt>
            <dd className={`figure mt-1.5 text-[2.25rem] ${value ? "" : "text-muted"}`}>
              {value.toLocaleString()}
            </dd>
          </div>
        ))}
      </dl>
      {notes.map((note) => (
        <p key={note} className="mt-3 text-sm text-muted">
          {note}
        </p>
      ))}
    </Section>
  );
}

function Review({ items }) {
  return (
    <Section title="Muscle guesses to check" aside={items.length}>
      <p className="mt-4 max-w-prose text-sm text-muted">
        Hevy didn't say clearly which muscles these train, so LiftSync guessed. The guesses feed the muscle
        chart on Progress.
      </p>
      <ul className="mt-3">
        {items.map((item) => (
          <li
            key={item.exercise_id}
            className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-b border-rule py-3"
          >
            <span>{item.exercise_name}</span>
            <span className="text-sm text-muted">
              {item.muscles.length
                ? list(
                    item.muscles.map(
                      (m) => `${muscleLabel(m.muscle_group).toLowerCase()} ${Math.round(m.contribution * 100)}%`
                    )
                  )
                : "No muscles, so it's left out of the chart"}
            </span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Disconnect({ onDisconnect, loading, disabled }) {
  const [open, setOpen] = useState(false);
  const [deleteImported, setDeleteImported] = useState(false);

  if (!open) {
    return (
      <TextButton onClick={() => setOpen(true)} disabled={disabled} className="text-sm">
        Disconnect Hevy
      </TextButton>
    );
  }

  return (
    <Section title="Disconnect Hevy?">
      <p className="mt-4 max-w-prose text-muted">
        LiftSync forgets your API key. Imported workouts stay unless you delete them too.
      </p>
      <label className="mt-4 flex cursor-pointer items-center gap-3">
        <input
          type="checkbox"
          checked={deleteImported}
          onChange={(e) => setDeleteImported(e.target.checked)}
          className="h-5 w-5 accent-alert"
        />
        Also delete every workout imported from Hevy
      </label>
      <div className="mt-6 flex flex-wrap gap-3">
        {/* The label names the consequence, so the button is honest even to
            someone who skipped the text above it. */}
        <Button
          variant="danger"
          onClick={() => onDisconnect(deleteImported)}
          loading={loading}
          disabled={disabled}
        >
          {deleteImported ? "Disconnect and delete workouts" : "Disconnect"}
        </Button>
        <Button variant="quiet" onClick={() => setOpen(false)} disabled={disabled}>
          Cancel
        </Button>
      </div>
    </Section>
  );
}
