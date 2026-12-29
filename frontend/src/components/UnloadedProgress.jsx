/**
 * Progress for lifts with no weight to estimate a 1RM from.
 *
 * e1RM is weight x something, so for a pull-up it is always zero and the
 * usual chart is a flat line. What moves instead:
 *
 *   bodyweight lifts -> reps in the best set   (more is better)
 *   assisted lifts   -> help from the machine  (LESS is better)
 *
 * That flipped direction is why both go through one `better` function.
 * Colours, the "best" figure and the PR badge all ask it, so none of them
 * can disagree about which way is up.
 */

import { delta, fullDate, shortDate } from "../lib/format";
import { TrendChart } from "./charts";
import { Badge, Card, CardHeader, Stat } from "./ui";

const METRICS = {
  assisted: {
    label: "Assistance",
    unit: null, // the lifter's own: kg or lb
    value: (point) => point.assistance,
    show: (n) => n.toFixed(1),
    better: (a, b) => a < b,
    bestLabel: "Least help",
    subtitle: "Help from the machine each session. Lower means stronger.",
  },
  bodyweight: {
    label: "Best set",
    unit: "reps",
    value: (point) => point.top_reps,
    show: (n) => String(n),
    better: (a, b) => a > b,
    bestLabel: "Most reps",
    subtitle: "Most reps in one set each session.",
  },
};

/** "loaded" keeps the normal 1RM view; the other two come here. */
export function liftKind(points) {
  if (!points?.length || points.some((p) => p.top_weight > 0)) return "loaded";
  return points.some((p) => p.assistance > 0) ? "assisted" : "bodyweight";
}

/** `points` arrive already converted to `weightUnit`. */
export default function UnloadedProgress({ points, kind, exercise, weeks, weightUnit }) {
  const metric = METRICS[kind];
  const unit = metric.unit ?? weightUnit;

  // Walk the sessions once, oldest first, noting each new best as it is set.
  let best = null;
  const rows = points.map((point, index) => {
    const value = metric.value(point);
    const isBest = best === null || metric.better(value, best.value);
    if (isBest) best = { value, on: point.performed_on };
    return {
      ...point,
      value,
      label: shortDate(point.performed_on),
      change: index === 0 ? null : value - metric.value(points[index - 1]),
      isBest,
    };
  });

  const latest = rows[rows.length - 1];
  const change = latest.value - rows[0].value;
  const tone = (n) =>
    !n ? "default" : metric.better(n, 0) ? "accent" : "danger";
  const showChange = (n) =>
    kind === "assisted" ? delta(n) : `${n > 0 ? "+" : ""}${n}`;

  return (
    <>
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card>
          <Stat label={metric.label} value={metric.show(latest.value)} unit={unit} />
        </Card>
        <Card>
          <Stat
            label="Change"
            value={showChange(change)}
            unit={unit}
            tone={tone(change)}
            delta={`over ${weeks} weeks`}
          />
        </Card>
        <Card>
          <Stat
            label={metric.bestLabel}
            value={metric.show(best.value)}
            unit={unit}
            delta={fullDate(best.on)}
          />
        </Card>
        <Card>
          <Stat label="Sessions" value={rows.length} />
        </Card>
      </div>

      <Card className="mb-6">
        <CardHeader
          title={exercise?.name || "Progression"}
          subtitle={metric.subtitle}
          action={<Badge>{kind}</Badge>}
        />
        <TrendChart
          data={rows}
          name={metric.label}
          format={(v) => `${metric.show(v)} ${unit}`}
          height={300}
        />
      </Card>

      <Card padded={false}>
        <div className="p-5">
          <CardHeader title="Session detail" subtitle="Working sets only" />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-y border-ink-800 text-left text-[11px] uppercase tracking-widest text-ink-400">
                <th className="px-5 py-2.5 font-medium">Date</th>
                {kind === "assisted" && (
                  <th className="px-5 py-2.5 text-right font-medium">Assistance</th>
                )}
                <th className="px-5 py-2.5 text-right font-medium">Most reps</th>
                <th className="px-5 py-2.5 text-right font-medium">Change</th>
              </tr>
            </thead>
            <tbody>
              {[...rows].reverse().map((row) => (
                <tr
                  key={row.performed_on}
                  className="border-b border-ink-850 transition-colors last:border-0 hover:bg-ink-850"
                >
                  <td className="px-5 py-3 text-ink-200">
                    <span className="flex items-center gap-2">
                      {fullDate(row.performed_on)}
                      {row.isBest && <Badge tone="accent">PR</Badge>}
                    </span>
                  </td>
                  {kind === "assisted" && (
                    <td className="tnum px-5 py-3 text-right font-medium text-ink-100">
                      {row.assistance.toFixed(1)} {unit}
                    </td>
                  )}
                  <td className="tnum px-5 py-3 text-right text-ink-300">{row.top_reps}</td>
                  <td
                    className={`tnum px-5 py-3 text-right ${
                      { accent: "text-accent", danger: "text-danger", default: "text-ink-400" }[
                        tone(row.change)
                      ]
                    }`}
                  >
                    {row.change === null ? "—" : showChange(row.change)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
