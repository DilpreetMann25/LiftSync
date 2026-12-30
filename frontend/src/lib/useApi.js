/**
 * Load data from the API.
 *
 * Every screen needs the same three things: the data, whether it is still
 * loading, and what went wrong. Written by hand each time, one of them
 * eventually forgets the error case and shows "nothing here yet" when the
 * truth is "that failed".
 */

import { useCallback, useEffect, useRef, useState } from "react";

export function useApi(fetcher, deps = [], { skip = false } = {}) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(!skip);
  const [error, setError] = useState(null);

  // Bumping this forces a re-run, which is how refresh() works.
  const [nonce, setNonce] = useState(0);
  const latestRequest = useRef(0);

  useEffect(() => {
    // Guards against a race: move along the day strip quickly and two
    // requests are in flight at once. If the first resolves last, it would
    // overwrite the newer data. Only the most recent may set state.
    const requestId = ++latestRequest.current;
    const isLatest = () => requestId === latestRequest.current;

    if (skip) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);

    // Old data is left in place while new data loads. Screens dim it
    // instead of blanking, so nothing jumps around.
    fetcher()
      .then((result) => isLatest() && setData(result))
      .catch((err) => isLatest() && setError(err))
      .finally(() => isLatest() && setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce, skip]);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);

  return { data, loading, error, refresh, setData };
}

/**
 * A value that waits until it stops changing.
 *
 * Dragging along the day strip passes over dozens of days. The headline
 * follows every one; the requests wait for this.
 */
export function useSettled(value, delay = 140) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}
