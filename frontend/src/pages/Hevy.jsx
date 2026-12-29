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
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { useApi } from "../lib/useApi";
import { useAuth } from "../context/AuthContext";
import { dateTime, muscleLabel } from "../lib/format";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ErrorState,
  Input,
  PageHeader,
  Select,
  Skeleton,
  Spinner,
  Stat,
} from "../components/ui";

const DETECTED_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** Every zone the browser knows, plus the ones we need to be there. */
function timeZoneOptions(current) {
  // Optional call: older browsers lack supportedValuesOf, and there the
  // detected zone alone is still enough to connect.
  const known = Intl.supportedValuesOf?.("timeZone") ?? [];
  return [...new Set(["UTC", DETECTED_ZONE, current, ...known])].sort();
}

const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;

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
    <div className="animate-fade-up">
      <PageHeader
        title="Hevy sync"
        description="Log in Hevy, analyse here. Each sync matches LiftSync to your Hevy history."
        action={
          connected && (
            <Button size="lg" onClick={sync} loading={phase === "syncing"} disabled={phase !== null}>
              {phase === "syncing" ? "Syncing…" : "Sync now"}
            </Button>
          )
        }
      />

      {error && (
        <div
          className="mb-5 rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger"
          role="alert"
        >
          {error.message}
        </div>
      )}

      {/* `!status.data` matters: a background refresh also sets loading,
          and swapping the page for skeletons after every sync would make
          it flicker. */}
      {!status.data && status.loading ? (
        <Skeleton className="h-72 w-full" />
      ) : !status.data && status.error ? (
        <Card>
          <ErrorState error={status.error} onRetry={status.refresh} />
        </Card>
      ) : connected ? (
        <div className="space-y-6">
          {phase === "syncing" && <SyncingCard found={status.data.workouts_in_hevy} />}
          {result && <ResultCard run={result} />}
          <StatusCard status={status.data} timezone={user.timezone} hideRun={error !== null} />
          {review.data?.length > 0 && <ReviewCard items={review.data} />}
          <DisconnectCard
            onDisconnect={disconnect}
            loading={phase === "disconnecting"}
            disabled={phase !== null}
          />
        </div>
      ) : (
        <ConnectCard
          savedZone={user.timezone}
          onConnect={connect}
          loading={phase === "connecting"}
        />
      )}
    </div>
  );
}

function ConnectCard({ savedZone, onConnect, loading }) {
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
    <Card className="max-w-xl">
      <CardHeader
        title="Connect your Hevy account"
        subtitle="Needs Hevy Pro, because Hevy only gives API keys to Pro members."
      />

      <form onSubmit={submit} className="space-y-4">
        <Input
          label="Hevy API key"
          type="password"
          // Not "off", which browsers ignore on password fields. With
          // autofill on, a saved LiftSync password could land here and
          // be sent to Hevy as if it were an API key.
          autoComplete="new-password"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder="Paste your key"
          hint="Stored encrypted, and never shown again."
          required
        />

        <div>
          <Select
            label="Time zone"
            value={timezone}
            onChange={(e) => setTimezone(e.target.value)}
          >
            {timeZoneOptions(timezone).map((zone) => (
              <option key={zone} value={zone}>
                {zone.replaceAll("_", " ")}
              </option>
            ))}
          </Select>
          <p className="mt-1 text-xs text-ink-400">
            Puts late-night sessions on the right day.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4 pt-1">
          {/* 8 is the shortest key the API accepts. */}
          <Button type="submit" size="lg" loading={loading} disabled={apiKey.trim().length < 8}>
            {loading ? "Checking key…" : "Connect and import"}
          </Button>
          <a
            href="https://hevy.com/settings?developer"
            target="_blank"
            rel="noreferrer"
            className="text-xs text-ink-300 underline decoration-ink-600 underline-offset-4 hover:text-ink-100"
          >
            Get your key from Hevy
          </a>
        </div>
      </form>
    </Card>
  );
}

function SyncingCard({ found }) {
  return (
    <Card>
      <div className="flex items-center gap-4" role="status">
        <Spinner size={20} className="shrink-0 text-accent" />
        <div>
          <p className="text-sm font-medium text-ink-100">
            {found ? `Importing ${plural(found, "workout")} from Hevy` : "Reading your Hevy history"}
          </p>
          <p className="mt-0.5 text-xs text-ink-400">
            The first sync is the slowest. If it fails partway, nothing is saved.
          </p>
        </div>
      </div>
    </Card>
  );
}

function ResultCard({ run }) {
  const changed = run.workouts_created + run.workouts_updated + run.workouts_deleted;

  // Skipped data is said out loud. Otherwise a missing cardio session
  // looks like a bug in the import.
  const notes = [
    run.exercises_created > 0 &&
      `${plural(run.exercises_created, "exercise")} added to your library.`,
    run.sets_skipped > 0 &&
      `${plural(run.sets_skipped, "set")} skipped: cardio, timed or distance work has no weight and reps to store.`,
    run.workouts_skipped > 0 &&
      `${plural(run.workouts_skipped, "workout")} skipped for the same reason.`,
  ].filter(Boolean);

  return (
    <Card className="border-accent/30 animate-fade-up" role="status">
      <CardHeader
        title={changed ? "Sync complete" : "Already up to date"}
        action={
          <Link to="/">
            <Button variant="secondary" size="sm">
              View dashboard
            </Button>
          </Link>
        }
      />
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat
          label="New"
          value={run.workouts_created}
          tone={run.workouts_created ? "accent" : "default"}
        />
        <Stat label="Updated" value={run.workouts_updated} />
        <Stat
          label="Removed"
          value={run.workouts_deleted}
          tone={run.workouts_deleted ? "warn" : "default"}
        />
        <Stat label="Unchanged" value={run.workouts_unchanged} />
      </div>
      {notes.length > 0 && (
        <ul className="mt-4 space-y-1 border-t border-ink-800 pt-3 text-xs text-ink-400">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
    </Card>
  );
}

const RUN_TONES = { succeeded: "accent", failed: "danger", running: "info" };

function StatusCard({ status, timezone, hideRun }) {
  const run = status.last_run;

  const rows = [
    ["Last synced", status.last_synced_at ? dateTime(status.last_synced_at) : "Never"],
    ["Connected", dateTime(status.connected_at)],
    ["Time zone", timezone.replaceAll("_", " ")],
  ];

  return (
    <Card>
      <CardHeader
        title="Connection"
        subtitle="Hevy is the source of truth. Edits and deletions there carry over; workouts logged by hand here are never touched."
        action={<Badge tone="accent">Connected</Badge>}
      />
      <dl className="grid gap-4 sm:grid-cols-3">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-ink-400">{label}</dt>
            <dd className="tnum mt-1 text-sm text-ink-100">{value}</dd>
          </div>
        ))}
      </dl>
      {/* Only for a failure from an earlier visit. "Last synced" already
          covers a success, and a fresh failure has the red banner. */}
      {run && run.status !== "succeeded" && !hideRun && (
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-ink-800 pt-3 text-xs text-ink-400">
          <Badge tone={RUN_TONES[run.status]}>{run.status}</Badge>
          <span>
            {run.status === "failed"
              ? `The last attempt, ${dateTime(run.started_at)}, changed nothing.`
              : `A sync started ${dateTime(run.started_at)}.`}
          </span>
        </div>
      )}
    </Card>
  );
}

function ReviewCard({ items }) {
  return (
    <Card padded={false}>
      <div className="px-5 pt-5">
        <CardHeader
          title="Muscle guesses to check"
          subtitle="Hevy didn't say clearly which muscles these train. The guesses feed your volume charts."
          action={<Badge tone="warn">{items.length}</Badge>}
        />
      </div>
      <ul className="border-t border-ink-800">
        {items.map((item) => (
          <li
            key={item.exercise_id}
            className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-ink-850 px-5 py-3 last:border-0"
          >
            <span className="text-sm text-ink-200">{item.exercise_name}</span>
            <span className="flex flex-wrap gap-1.5">
              {item.muscles.length ? (
                item.muscles.map((m) => (
                  <Badge key={m.muscle_group}>
                    {muscleLabel(m.muscle_group)}
                    <span className="tnum text-ink-400">
                      {Math.round(m.contribution * 100)}%
                    </span>
                  </Badge>
                ))
              ) : (
                <Badge tone="warn">No muscles, so not in volume charts</Badge>
              )}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function DisconnectCard({ onDisconnect, loading, disabled }) {
  const [open, setOpen] = useState(false);
  const [deleteImported, setDeleteImported] = useState(false);

  if (!open) {
    return (
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)} disabled={disabled}>
        Disconnect Hevy
      </Button>
    );
  }

  return (
    <Card className="max-w-xl">
      <CardHeader
        title="Disconnect Hevy?"
        subtitle="LiftSync forgets your API key. Imported workouts stay unless you delete them too."
      />
      <label className="flex items-start gap-2.5 text-sm text-ink-200">
        <input
          type="checkbox"
          checked={deleteImported}
          onChange={(e) => setDeleteImported(e.target.checked)}
          className="mt-0.5 h-4 w-4 accent-danger"
        />
        Also delete every workout imported from Hevy
      </label>
      <div className="mt-5 flex flex-wrap gap-2">
        {/* The label names the consequence, so the button is honest even
            to someone who skipped the text above it. */}
        <Button
          variant="danger"
          onClick={() => onDisconnect(deleteImported)}
          loading={loading}
          disabled={disabled}
        >
          {deleteImported ? "Disconnect and delete workouts" : "Disconnect"}
        </Button>
        <Button variant="ghost" onClick={() => setOpen(false)} disabled={disabled}>
          Cancel
        </Button>
      </div>
    </Card>
  );
}
