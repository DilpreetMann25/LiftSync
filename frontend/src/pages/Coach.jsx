/**
 * The AI coach.
 *
 * Two things this screen does that a normal page doesn't:
 *
 *   1. Fill a 10 to 30 second wait honestly. It says how long it takes and
 *      counts up. It does not show made-up progress steps, because the app
 *      can't see what the model is doing until it finishes.
 *   2. Show its work. The look-ups it chose are listed beside the answer,
 *      so the advice can be judged instead of just believed.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { Page } from "../components/Shell";
import { Button, PageTitle, Problem, Section, Spinner, fieldClass } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useUnits } from "../context/useUnits";
import { api } from "../lib/api";
import { plural } from "../lib/format";

const suggestionsFor = (unit) => [
  `I'm stuck on overhead press at ${unit === "lb" ? "135 lb" : "60 kg"}. What should I do?`,
  "Is my shoulder volume too low, or is recovery the problem?",
  "My bench is climbing but my squat isn't. Why?",
  "Am I eating enough to keep getting stronger?",
];

const LOOKUPS = {
  detect_plateaus: "Checked which lifts have stalled",
  exercise_progression: "Read a lift's history, session by session",
  muscle_group_volume: "Added up the work for a muscle group",
  nutrition_summary: "Averaged calories and macros",
  bodyweight_trend: "Checked the bodyweight trend",
  list_available_exercises: "Looked through your exercises",
};

/** The same look-up three times in a row is one line with a count. */
function groupLookups(tools) {
  const counts = new Map();
  for (const tool of tools) counts.set(tool, (counts.get(tool) ?? 0) + 1);
  return [...counts];
}

/**
 * The last answer is kept for this tab. It took half a minute to make, and
 * going to check a chart it mentions should not throw it away.
 */
function readSaved(key) {
  try {
    return JSON.parse(sessionStorage.getItem(key));
  } catch {
    return null;
  }
}

export default function Coach() {
  const { user } = useAuth();
  const units = useUnits();
  const location = useLocation();
  const navigate = useNavigate();
  const storageKey = `liftsync_coach_${user.id}`;

  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState(() => readSaved(storageKey));
  const [asking, setAsking] = useState(null); // the question in flight
  const [failure, setFailure] = useState(null); // { question, error }

  const ask = useCallback(
    async (text) => {
      const q = text.trim();
      setQuestion("");
      setFailure(null);
      setAnswer(null);
      setAsking(q);
      try {
        const result = await api.askCoach(q);
        setAnswer(result);
        try {
          sessionStorage.setItem(storageKey, JSON.stringify(result));
        } catch {
          // Private browsing can refuse storage. The answer is still on screen.
        }
      } catch (error) {
        setFailure({ question: q, error });
      } finally {
        setAsking(null);
      }
    },
    [storageKey]
  );

  // A question sent here from another screen is asked straight away. The ref
  // matters: StrictMode runs effects twice, which would ask twice.
  const handled = useRef(null);
  const incoming = location.state?.question;
  useEffect(() => {
    if (!incoming || handled.current === location.key) return;
    handled.current = location.key;
    // Cleared from the address entry, so a refresh doesn't ask again.
    navigate("/coach", { replace: true, state: null });
    ask(incoming);
  }, [incoming, location.key, navigate, ask]);

  function submit(event) {
    event.preventDefault();
    if (question.trim().length >= 5 && !asking) ask(question);
  }

  const idle = !asking && !answer && !failure;

  return (
    <Page>
      <PageTitle note={idle ? "It reads your training, food and bodyweight before it answers, and shows you what it looked at." : null}>
        Coach
      </PageTitle>

      <form onSubmit={submit} className="flex max-w-3xl gap-2.5">
        <input
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder={answer ? "Ask something else" : "Ask about a lift, your volume, your food"}
          aria-label="Your question"
          maxLength={1000}
          disabled={Boolean(asking)}
          className={`${fieldClass} !h-12`}
        />
        <Button type="submit" size="lg" disabled={question.trim().length < 5 || Boolean(asking)}>
          Ask
        </Button>
      </form>

      {idle && (
        <ul className="mt-8 max-w-3xl border-t border-rule">
          {suggestionsFor(units.unit).map((suggestion) => (
            <li key={suggestion} className="border-b border-rule">
              <button
                type="button"
                onClick={() => ask(suggestion)}
                className="w-full py-3.5 text-left text-muted transition-colors hover:text-ink"
              >
                {suggestion}
              </button>
            </li>
          ))}
        </ul>
      )}

      {asking && <Waiting question={asking} />}

      {failure && (
        <div className="mt-10 max-w-3xl">
          <p className="voice">{failure.question}</p>
          <Problem
            error={
              failure.error.status === 503
                ? "The coach isn't set up on this server. It needs a GEMINI_API_KEY."
                : failure.error
            }
            onRetry={() => ask(failure.question)}
          />
        </div>
      )}

      {answer && <Answer answer={answer} />}
    </Page>
  );
}

function Waiting({ question }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="mt-10 max-w-3xl">
      <p className="voice">{question}</p>
      <p className="mt-4 flex items-center gap-3 text-muted" role="status">
        <Spinner />
        <span>
          Reading your history. This usually takes 10 to 30 seconds.
          {/* Hidden from screen readers, which would announce every second. */}
          <span className="tnum ml-2" aria-hidden="true">
            {seconds}s
          </span>
        </span>
      </p>
      {seconds >= 40 && <p className="mt-2 text-muted">Slower than usual, but still going.</p>}
    </div>
  );
}

function Answer({ answer }) {
  const { program } = answer;
  return (
    <article className="mt-12">
      <div className="grid gap-x-16 gap-y-12 lg:grid-cols-[1.7fr_1fr]">
        <div>
          <p className="text-muted">{answer.question}</p>
          <h2 className="voice mt-3 !text-[1.75rem] !leading-snug">{program.diagnosis}</h2>
          <p className="mt-5 max-w-prose whitespace-pre-line text-base leading-relaxed">
            {program.reasoning}
          </p>
          {program.nutrition_note && (
            <>
              <h3 className="mt-7 text-sm text-muted">Food</h3>
              <p className="mt-1 max-w-prose text-base leading-relaxed">{program.nutrition_note}</p>
            </>
          )}
        </div>

        <Section title="What it looked at" aside={plural(answer.tools_used.length, "look-up")}>
          <ul>
            {groupLookups(answer.tools_used).map(([tool, count]) => (
              <li key={tool} className="flex justify-between gap-4 border-b border-rule py-2.5 text-[0.9375rem]">
                {LOOKUPS[tool] ?? tool}
                {count > 1 && <span className="tnum text-muted">{count} times</span>}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[0.8125rem] text-muted">
            {`${answer.model}, ${(answer.input_tokens + answer.output_tokens).toLocaleString()} tokens`}
          </p>
        </Section>
      </div>

      {program.weeks.length > 0 && (
        <Section
          title={`Your ${program.weeks.length}-week block`}
          aside={program.target_exercise ? `For your ${program.target_exercise}` : null}
          className="mt-14"
        >
          <div className="grid gap-x-16 md:grid-cols-2">
            {program.weeks.map((week) => (
              <Week key={week.week_number} week={week} />
            ))}
          </div>
        </Section>
      )}

      <p className="mt-10 max-w-prose text-sm text-muted">
        Written by an AI from what you logged. It isn't medical advice, so see a professional about pain
        or an injury.
      </p>
    </article>
  );
}

function Week({ week }) {
  return (
    <div className="pt-8">
      <h3 className="text-[1.0625rem]">Week {week.week_number}</h3>
      <p className="mt-0.5 text-muted">{week.focus}</p>
      <ul className="mt-3 border-t border-rule">
        {week.exercises.map((exercise, i) => (
          <li key={i} className="border-b border-rule py-3">
            <div className="flex items-baseline justify-between gap-4">
              <span>{exercise.exercise_name}</span>
              <span className="figure shrink-0 text-xl">
                {exercise.sets} × {exercise.reps}
              </span>
            </div>
            <p className="mt-0.5 text-sm text-muted">
              {[exercise.intensity, exercise.notes].filter(Boolean).join(". ")}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}
