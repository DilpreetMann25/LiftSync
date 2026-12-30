/** The frame around every signed-in screen: logo, navigation, account menu. */

import { Component, useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { useAuth } from "../context/AuthContext";
import { useLiveWorkout } from "../context/LiveWorkout";
import { clock } from "../lib/clock";
import { useNow } from "../lib/useNow";
import { Button, Segmented } from "./ui";

const NAV = [
  { to: "/", label: "Today", end: true },
  { to: "/workout", label: "Workout" },
  { to: "/progress", label: "Progress" },
  { to: "/coach", label: "Coach" },
];

export function Logo({ wordmark = "inline" }) {
  return (
    <span className="flex items-center gap-2">
      <svg viewBox="0 0 16 16" className="h-4 w-4" aria-hidden="true">
        <path d="M3 14V9M8 14V6M13 14V2" stroke="currentColor" strokeWidth="2.25" />
      </svg>
      <span className={`font-semibold tracking-tight [font-stretch:108%] ${wordmark}`}>LiftSync</span>
    </span>
  );
}

export default function Shell() {
  const { pathname } = useLocation();
  // React Router keeps the scroll position between pages. Arriving halfway
  // down a new one is disorienting.
  // The braces matter: newer browsers return a promise from scrollTo, and
  // React would mistake a returned value for this effect's cleanup function.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-30 bg-ground/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-[78rem] items-center gap-4 px-5 sm:gap-9 sm:px-10">
          {/* The smallest phones have room for the menu or the logo, not both. */}
          <Link to="/" aria-label="LiftSync, go to today" className="max-[350px]:hidden">
            <Logo wordmark="hidden sm:inline" />
          </Link>
          <nav className="flex gap-4 text-[0.9375rem] max-[350px]:gap-3 max-[350px]:text-sm sm:gap-7">
            {NAV.map(({ to, label, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  `border-b py-1 transition-colors ${
                    isActive ? "border-ink text-ink" : "border-transparent text-muted hover:text-ink"
                  }`
                }
              >
                {label}
              </NavLink>
            ))}
          </nav>
          <AccountMenu />
        </div>
        {!pathname.startsWith("/workout") && <InProgressBar />}
      </header>
      {/* flex column, so Today can pin its day strip to the bottom edge */}
      <main className="flex flex-1 flex-col">
        {/* key: a new page gets a fresh boundary, so leaving is a way out. */}
        <ErrorBoundary key={pathname}>
          <Outlet />
        </ErrorBoundary>
      </main>
    </div>
  );
}

/**
 * Catches a crash while drawing a page.
 *
 * Without one, React removes the whole app and leaves a blank window. This
 * is the one job that still needs a class: there is no hook for it.
 */
class ErrorBoundary extends Component {
  state = { crashed: false };

  static getDerivedStateFromError() {
    return { crashed: true };
  }

  render() {
    if (!this.state.crashed) return this.props.children;
    return (
      <Page>
        <p className="mb-5 max-w-prose">
          This page ran into a bug and couldn't be drawn. Your data is safe.
        </p>
        <Button variant="secondary" onClick={() => window.location.reload()}>
          Reload the page
        </Button>
      </Page>
    );
  }
}

/** A way back to the workout from any other page. */
function InProgressBar() {
  const { session } = useLiveWorkout();
  const now = useNow(session !== null);
  if (!session) return null;
  return (
    <Link to="/workout/live" className="block bg-raised transition-colors hover:bg-lifted">
      <span className="mx-auto flex h-11 max-w-[78rem] items-center justify-between gap-4 px-5 text-sm sm:px-10">
        <span className="flex min-w-0 items-center gap-2.5">
          <span className="h-2 w-2 shrink-0 rounded-full bg-work" aria-hidden="true" />
          <span className="truncate">{session.title || "Workout"} in progress</span>
          <span className="tnum text-muted">{clock((now - session.startedAt) / 1000)}</span>
        </span>
        <span className="shrink-0 underline decoration-edge underline-offset-4">Carry on</span>
      </span>
    </Link>
  );
}

/** Column width and side padding shared by every page. */
export function Page({ children, className = "" }) {
  return (
    <div className={`mx-auto w-full max-w-[78rem] px-5 pb-20 pt-6 sm:px-10 sm:pt-10 ${className}`}>
      {children}
    </div>
  );
}

function AccountMenu() {
  const { user, logout, updateProfile } = useAuth();
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const box = useRef(null);
  const button = useRef(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event) => !box.current?.contains(event.target) && setOpen(false);
    const onKey = (event) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      button.current?.focus(); // back to where the keyboard was
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function chooseUnits(units) {
    if (units === user.units) return;
    setSaving(true);
    setFailed(false);
    try {
      await updateProfile({ units });
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  const row = "flex h-11 w-full items-center px-4 text-left text-[0.9375rem] transition-colors hover:bg-lifted";

  return (
    <div ref={box} className="relative ml-auto">
      <button
        ref={button}
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label="Account and settings"
        className="flex h-10 w-10 items-center justify-center rounded-full border border-rule transition-colors hover:border-muted"
      >
        <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
          <circle cx="8" cy="5.5" r="2.6" />
          <path d="M3 13.5c.6-2.6 2.5-3.8 5-3.8s4.4 1.2 5 3.8" />
        </svg>
      </button>

      {open && (
        <div className="absolute right-0 top-12 w-64 overflow-hidden rounded-xl border border-rule bg-raised shadow-2xl">
          <div className="border-b border-rule px-4 py-3">
            <div className="truncate">{user.display_name}</div>
            <div className="truncate text-sm text-muted">{user.email}</div>
          </div>
          <div className="flex items-center justify-between border-b border-rule px-4 py-2.5">
            <span className="text-[0.9375rem]">Weights in</span>
            <Segmented
              label="Weight units"
              value={user.units}
              onChange={chooseUnits}
              disabled={saving}
              options={[
                { value: "metric", label: "kg" },
                { value: "imperial", label: "lb" },
              ]}
            />
          </div>
          {failed && (
            <p className="px-4 pt-2 text-sm text-alert" role="alert">
              That didn't save. Try again.
            </p>
          )}
          <Link to="/hevy" onClick={() => setOpen(false)} className={row}>
            Hevy sync
          </Link>
          <button type="button" onClick={logout} className={`${row} border-t border-rule text-muted`}>
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
