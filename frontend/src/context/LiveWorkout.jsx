/**
 * The workout in progress, available to every page.
 *
 * It lives on the device, not on the server, and is written down after every
 * change. So a locked phone, a closed tab or a basement with no signal costs
 * nothing: open the app again and it is exactly where it was. The server
 * hears about it once, when it is finished.
 *
 * The rules are in lib/session.js. This file only keeps the result.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api, tokenStore } from "../lib/api";
import { useAuth } from "./AuthContext";

const LiveWorkoutContext = createContext(null);

/** Well inside the hour a login lasts. */
const RENEW_EVERY = 20 * 60_000;

function read(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null; // unreadable or blocked storage
  }
}

export function LiveWorkoutProvider({ children }) {
  const { user } = useAuth();
  const key = `liftsync_live_${user.id}`;
  const [session, setSession] = useState(() => read(key));

  useEffect(() => {
    try {
      if (session) localStorage.setItem(key, JSON.stringify(session));
      else localStorage.removeItem(key);
    } catch {
      // Storage full or blocked. The workout still runs, it just wouldn't
      // survive the page closing.
    }
  }, [key, session]);

  // Open in two tabs? Follow whichever one changed last, so the older copy
  // can't overwrite the newer. The browser only sends this to OTHER tabs.
  useEffect(() => {
    const onStorage = (event) => event.key === key && setSession(read(key));
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [key]);

  // A login lasts an hour and a workout is often longer. Without this,
  // pressing Finish would ask for a password.
  const isLive = session !== null;
  useEffect(() => {
    if (!isLive) return;
    let renewedAt = 0;
    const renew = async () => {
      if (document.hidden || Date.now() - renewedAt < RENEW_EVERY) return;
      renewedAt = Date.now();
      try {
        tokenStore.set((await api.refresh()).access_token);
      } catch {
        renewedAt = 0; // no signal: try again at the next chance
      }
    };
    renew();
    const timer = setInterval(renew, 60_000);
    // Phones freeze timers while locked, so also check on waking up.
    document.addEventListener("visibilitychange", renew);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", renew);
    };
  }, [isLive]);

  /** change(addSet, exerciseKey) runs addSet(session, exerciseKey). */
  const change = useCallback(
    (rule, ...args) => setSession((current) => current && rule(current, ...args)),
    []
  );

  const value = useMemo(
    () => ({ session, change, begin: setSession, clear: () => setSession(null) }),
    [session, change]
  );
  return <LiveWorkoutContext.Provider value={value}>{children}</LiveWorkoutContext.Provider>;
}

export function useLiveWorkout() {
  const context = useContext(LiveWorkoutContext);
  if (!context) throw new Error("useLiveWorkout must be used inside <LiveWorkoutProvider>");
  return context;
}
