import { useEffect, useState } from "react";

/**
 * The current time, updated every second while `running`.
 *
 * Only ever used to compare against a saved start or end time. Counting the
 * ticks instead would fall behind whenever the phone is locked, because
 * browsers pause timers in the background.
 */
export function useNow(running = true) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!running) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [running]);
  return now;
}
