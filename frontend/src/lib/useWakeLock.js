import { useEffect } from "react";

/**
 * Keep the screen on while this page is open.
 *
 * Browsers drop the lock whenever the page is hidden, so it is asked for
 * again on every return. Where it isn't supported, or on low battery, the
 * request fails and the screen simply dims as usual.
 */
export function useWakeLock() {
  useEffect(() => {
    let lock = null;
    let left = false;
    const request = async () => {
      if (document.hidden || !navigator.wakeLock) return;
      try {
        const granted = await navigator.wakeLock.request("screen");
        // The page may have been left while the browser was deciding.
        if (left) granted.release();
        else lock = granted;
      } catch {
        // Not allowed right now. Nothing depends on it.
      }
    };
    request();
    document.addEventListener("visibilitychange", request);
    return () => {
      left = true;
      lock?.release().catch(() => {});
      document.removeEventListener("visibilitychange", request);
    };
  }, []);
}
