/** Sign in and sign up, on one screen. */

import { useState } from "react";
import { useNavigate } from "react-router";
import { Logo } from "../components/Shell";
import { Button, Field, Problem, TextButton } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { api } from "../lib/api";

/** Public on purpose: the README prints it too. */
const DEMO = { email: "demo@liftsync.app", password: "liftsync-demo-2026" };

export default function Auth() {
  const { login, register, notice } = useAuth();
  const navigate = useNavigate();
  const [isNew, setIsNew] = useState(false);
  const [form, setForm] = useState({ email: "", password: "", display_name: "" });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null); // "form" or "demo"

  const set = (key) => (event) => setForm({ ...form, [key]: event.target.value });

  async function run(which, action) {
    setError(null);
    setBusy(which);
    try {
      await action();
      // Nothing after this: signing in swaps this screen out.
    } catch (err) {
      setError(err);
      setBusy(null);
    }
  }

  const submit = (event) => {
    event.preventDefault();
    run("form", () => (isNew ? register(form) : login(form.email, form.password)));
  };

  const openDemo = () =>
    run("demo", () =>
      login(DEMO.email, DEMO.password, async () => {
        // The demo's data is refreshed weekly, so "today" is often empty.
        // Open on its latest training day instead of a blank page.
        const [latest] = await api.workouts(1).catch(() => []);
        if (latest) navigate(`/?day=${latest.performed_on}`, { replace: true });
      })
    );

  return (
    <div className="mx-auto flex min-h-dvh max-w-[78rem] flex-col px-5 sm:px-10">
      <header className="flex h-16 items-center">
        <Logo />
      </header>

      <main className="grid flex-1 items-center gap-x-24 gap-y-12 py-10 lg:grid-cols-[1.5fr_1fr]">
        <div>
          <h1 className="display text-[2.75rem] sm:text-[4.25rem]">
            Every set, every meal, one day at a time.
          </h1>
          <p className="mt-6 max-w-[34rem] text-lg text-muted">
            LiftSync brings in your training from Hevy, spots the lifts that have stopped moving, and
            gives you a coach that reads your history before it answers.
          </p>
          <div className="mt-9">
            <Button size="lg" onClick={openDemo} loading={busy === "demo"} disabled={busy !== null}>
              Open the demo
            </Button>
            <p className="mt-3 text-sm text-muted">
              Eight weeks of someone else's training. No account needed.
            </p>
          </div>
        </div>

        <div className="w-full max-w-md lg:justify-self-end">
          {notice && (
            <p className="mb-6 rounded-lg border border-rule bg-raised px-4 py-3 text-[0.9375rem]" role="status">
              {notice}
            </p>
          )}
          <h2 className="text-xl">{isNew ? "Create your account" : "Sign in"}</h2>
          <form onSubmit={submit} className="mt-6 space-y-4">
            {isNew && (
              <Field
                label="Name"
                value={form.display_name}
                onChange={set("display_name")}
                autoComplete="name"
                maxLength={100}
                required
              />
            )}
            <Field
              label="Email"
              type="email"
              value={form.email}
              onChange={set("email")}
              autoComplete="email"
              required
            />
            <Field
              label="Password"
              type="password"
              value={form.password}
              onChange={set("password")}
              // Tells password managers whether to fill one in or invent one.
              autoComplete={isNew ? "new-password" : "current-password"}
              minLength={8}
              maxLength={72}
              hint={isNew ? "At least 8 characters." : null}
              required
            />
            {error && <Problem error={error} className="" />}
            <Button
              type="submit"
              size="lg"
              variant="secondary"
              className="w-full"
              loading={busy === "form"}
              disabled={busy !== null}
            >
              {isNew ? "Create account" : "Sign in"}
            </Button>
          </form>
          <p className="mt-6 text-[0.9375rem] text-muted">
            {isNew ? "Already have an account? " : "New here? "}
            <TextButton
              onClick={() => {
                setIsNew(!isNew);
                setError(null);
              }}
              className="!text-ink"
            >
              {isNew ? "Sign in" : "Create an account"}
            </TextButton>
          </p>
        </div>
      </main>
    </div>
  );
}
