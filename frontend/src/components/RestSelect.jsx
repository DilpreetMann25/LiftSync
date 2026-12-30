import { restLabel } from "../lib/clock";

const CHOICES = [0, 30, 45, 60, 90, 120, 150, 180, 240, 300];

/** How long to rest between sets of one exercise. */
export default function RestSelect({ seconds, onChange, exerciseName }) {
  // The usual choices, plus this one if it isn't among them.
  const choices = [...new Set([...CHOICES, seconds])].sort((a, b) => a - b);
  return (
    <span className="relative inline-flex items-center text-sm">
      <select
        aria-label={`Rest between sets of ${exerciseName}`}
        value={seconds}
        onChange={(event) => onChange(Number(event.target.value))}
        // 16px on phones, or iPhones zoom in when it is tapped.
        className="h-9 appearance-none rounded-lg border border-edge bg-raised pl-3 pr-8 text-base text-ink outline-none focus:border-ink sm:text-sm"
      >
        {choices.map((choice) => (
          <option key={choice} value={choice}>
            {choice ? `Rest ${restLabel(choice)}` : "No rest"}
          </option>
        ))}
      </select>
      <svg viewBox="0 0 12 12" className="pointer-events-none absolute right-3 h-2.5 w-2.5 text-muted" aria-hidden="true">
        <path d="m2 4 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    </span>
  );
}
