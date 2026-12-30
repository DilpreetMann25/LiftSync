/** Lifts that have stopped moving, and the two useful things to do about it. */

import { Link } from "react-router";
import { shortDate } from "../lib/dates";
import { buttonClass, Section } from "./ui";

export default function Stalled({ plateaus, units, className = "" }) {
  if (!plateaus?.length) return null;

  return (
    <Section title={plateaus.length === 1 ? "Stuck lift" : "Stuck lifts"} className={className}>
      <ul>
        {plateaus.map((lift) => (
          <li
            key={lift.exercise_id}
            className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-rule py-4 last:border-0"
          >
            <div className="min-w-52 flex-1">
              <h3 className="text-[1.0625rem]">
                <Link
                  to={`/progress?exercise=${lift.exercise_id}`}
                  className="decoration-edge underline-offset-4 hover:underline"
                >
                  {lift.exercise_name}
                </Link>
              </h3>
              <p className="mt-0.5 text-sm text-muted">
                {`Best is ${units.weight(lift.best_e1rm)} estimated 1RM, set ${shortDate(lift.best_achieved_on)}. ${lift.recent_sessions} sessions since haven't beaten it.`}
              </p>
            </div>
            <div className="flex gap-2">
              <Link to={`/progress?exercise=${lift.exercise_id}`} className={buttonClass("secondary", "sm")}>
                See the trend
              </Link>
              <Link
                to="/coach"
                state={{ question: `My ${lift.exercise_name} is stuck. What should I do?` }}
                className={buttonClass("secondary", "sm")}
              >
                Ask the coach
              </Link>
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}
