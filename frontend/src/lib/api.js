/**
 * API client.
 *
 * One place that knows how to talk to the backend. Every component
 * calls these functions instead of fetch(), which means token
 * handling, error shaping, and URL construction exist once rather
 * than in twenty components that each get it slightly differently.
 *
 * Same instinct as app/analytics.py on the backend: keep the logic out of
 * the layer whose job is presentation.
 */

const TOKEN_KEY = "liftsync_token";

/**
 * NOTE ON TOKEN STORAGE
 * ---------------------
 * localStorage is readable by any JavaScript on the page, so a
 * cross-site-scripting bug would expose the token. The more secure
 * option is an httpOnly cookie, which JavaScript cannot read at all,
 * but that requires CSRF protection and backend cookie handling.
 *
 * localStorage is the standard choice for a bearer-token SPA and is
 * fine here. Worth knowing the tradeoff rather than not knowing there
 * is one.
 */
export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (token) => localStorage.setItem(TOKEN_KEY, token),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

/**
 * What to do when the server says the login is over.
 *
 * Clearing the token is not enough by itself: React does not know the
 * token changed, so the app stays on screen showing errors that "Try
 * again" can never fix. AuthContext registers a handler here that also
 * signs the person out of the interface.
 */
let onSessionEnd = () => {};
export function setSessionEndHandler(handler) {
  onSessionEnd = handler;
}

/** An HTTP error carrying the status code, so callers can branch on it. */
export class ApiError extends Error {
  constructor(status, message, detail) {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

/**
 * Turn FastAPI's error body into a single readable sentence.
 *
 * A 422 arrives as an array of per-field objects:
 *   [{loc: ["body","email"], msg: "value is not a valid email"}]
 * Showing that raw to a user is unacceptable, so it gets flattened.
 */
function describeError(status, body) {
  if (!body || !body.detail) {
    return status >= 500
      ? "LiftSync is restarting or having trouble."
      : `That didn't work (error ${status}).`;
  }

  if (typeof body.detail === "string") return body.detail;

  if (Array.isArray(body.detail)) {
    return body.detail
      .map((e) => {
        const field = Array.isArray(e.loc) ? e.loc[e.loc.length - 1] : "field";
        return `${field}: ${e.msg}`;
      })
      .join(" · ");
  }

  return `That didn't work (error ${status}).`;
}

async function request(path, { method = "GET", body, form, auth = true } = {}) {
  const headers = {};
  const token = tokenStore.get();

  if (auth && token) headers.Authorization = `Bearer ${token}`;

  let payload;
  if (form) {
    // The login endpoint follows the OAuth2 spec, which requires
    // form encoding rather than JSON.
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    payload = new URLSearchParams(form).toString();
  } else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(path, { method, headers, body: payload });
  } catch {
    // fetch only throws when no answer came back at all. The browser's own
    // message for that is "Failed to fetch", which helps nobody.
    throw new ApiError(0, "Can't reach LiftSync. Check your connection.");
  }

  if (response.status === 204) return null;

  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      // Nginx answers a timeout or a restart with an HTML page. Parsing
      // that blindly would show the user "Unexpected token '<'" instead
      // of the status code, which is the useful part.
      if (response.ok) {
        throw new ApiError(response.status, "The server sent an unreadable reply.");
      }
    }
  }

  if (!response.ok) {
    // Handled here, once, so no screen has to think about token expiry.
    if (response.status === 401 && auth) {
      tokenStore.clear();
      onSessionEnd();
    }
    throw new ApiError(response.status, describeError(response.status, data), data?.detail);
  }

  return data;
}

export const api = {
  register: (payload) =>
    request("/api/v1/auth/register", { method: "POST", body: payload, auth: false }),

  login: (email, password) =>
    request("/api/v1/auth/login", {
      method: "POST",
      // `username` not `email` -- fixed by the OAuth2 spec.
      form: { username: email, password },
      auth: false,
    }),

  me: () => request("/api/v1/auth/me"),

  updateMe: (changes) =>
    request("/api/v1/auth/me", { method: "PATCH", body: changes }),

  /** A fresh token while the old one still works. See LiveWorkout.jsx. */
  refresh: () => request("/api/v1/auth/refresh", { method: "POST" }),

  exercises: () => request("/api/v1/exercises"),

  createExercise: (exercise) => request("/api/v1/exercises", { method: "POST", body: exercise }),

  muscles: () => request("/api/v1/exercises/muscles"),

  /** The sets from the latest session of each exercise. */
  lastTime: (ids) =>
    ids.length
      ? request(`/api/v1/exercises/last-time?${ids.map((id) => `ids=${id}`).join("&")}`)
      : Promise.resolve([]),

  routines: () => request("/api/v1/routines"),

  /** Creates it without an id, replaces it with one. */
  saveRoutine: (routine, id) =>
    request(id ? `/api/v1/routines/${id}` : "/api/v1/routines", {
      method: id ? "PUT" : "POST",
      body: routine,
    }),

  deleteRoutine: (id) => request(`/api/v1/routines/${id}`, { method: "DELETE" }),

  workouts: (limit = 30) => request(`/api/v1/workouts?limit=${limit}`),

  workout: (id) => request(`/api/v1/workouts/${id}`),

  createWorkout: (payload) =>
    request("/api/v1/workouts", { method: "POST", body: payload }),

  deleteWorkout: (id) => request(`/api/v1/workouts/${id}`, { method: "DELETE" }),

  plateaus: (stallWeeks = 3) =>
    request(`/api/v1/analytics/plateaus?stall_weeks=${stallWeeks}`),

  progression: (exerciseId, weeks = 12) =>
    request(`/api/v1/analytics/exercises/${exerciseId}/progression?weeks=${weeks}`),

  /** Every lift trained in the window, with a point per session. */
  lifts: (weeks = 12) => request(`/api/v1/analytics/lifts?weeks=${weeks}`),

  muscleVolume: (weeks = 1) => request(`/api/v1/analytics/muscle-volume?weeks=${weeks}`),

  foods: () => request("/api/v1/foods"),

  createFood: (food) => request("/api/v1/foods", { method: "POST", body: food }),

  nutritionDay: (day) => request(`/api/v1/nutrition/days/${day}`),

  // Logging or removing a food answers with the whole day, recalculated.
  logFood: (entry) => request("/api/v1/nutrition/entries", { method: "POST", body: entry }),

  removeFood: (id) => request(`/api/v1/nutrition/entries/${id}`, { method: "DELETE" }),

  setTargets: (targets) =>
    request("/api/v1/nutrition/targets", { method: "PUT", body: targets }),

  bodyweight: (until, days = 30) => request(`/api/v1/bodyweight?until=${until}&days=${days}`),

  logBodyweight: (entry) => request("/api/v1/bodyweight", { method: "PUT", body: entry }),

  askCoach: (question) =>
    request("/api/v1/coach/ask", { method: "POST", body: { question } }),

  hevyStatus: () => request("/api/v1/integrations/hevy"),

  connectHevy: (apiKey) =>
    request("/api/v1/integrations/hevy", { method: "PUT", body: { api_key: apiKey } }),

  syncHevy: () => request("/api/v1/integrations/hevy/sync", { method: "POST" }),

  hevyReview: () => request("/api/v1/integrations/hevy/review"),

  disconnectHevy: (deleteImported = false) =>
    request(`/api/v1/integrations/hevy?delete_imported=${deleteImported}`, {
      method: "DELETE",
    }),
};
