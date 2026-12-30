/** Shared building blocks. A restyle happens here, once. */

import { useEffect, useRef } from "react";

const BUTTONS = {
  primary: "bg-ink text-ground hover:bg-white",
  secondary: "border border-edge text-ink hover:border-muted hover:bg-raised",
  quiet: "text-muted hover:text-ink",
  danger: "border border-alert/50 text-alert hover:bg-alert/10",
};

const SIZES = {
  sm: "h-8 px-3 text-[0.8125rem]",
  md: "h-10 px-4 text-sm",
  lg: "h-12 px-5",
};

/** The look on its own, for links. A <button> inside an <a> is invalid HTML
    and gives keyboard users two stops for one action. */
export const buttonClass = (variant = "primary", size = "md") =>
  `inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${BUTTONS[variant]} ${SIZES[size]}`;

export function Button({
  variant,
  size,
  className = "",
  loading = false,
  disabled = false,
  type = "button",
  children,
  ...rest
}) {
  return (
    <button
      type={type}
      className={`${buttonClass(variant, size)} ${className}`}
      // `disabled` is pulled out of `rest` on purpose. Left in there, the
      // spread below would overwrite this line, and a double click on a
      // loading button would submit twice.
      disabled={loading || disabled}
      {...rest}
    >
      {loading && <Spinner />}
      {children}
    </button>
  );
}

/** Text that acts like a button, for small inline actions. */
export function TextButton({ className = "", ...rest }) {
  return (
    <button
      type="button"
      className={`text-muted underline decoration-edge underline-offset-4 transition-colors hover:text-ink disabled:opacity-40 ${className}`}
      {...rest}
    />
  );
}

/* 16px text on phones is not a style choice: below that, iPhones zoom the
   whole page in whenever a field is tapped. */
export const fieldClass =
  "h-11 w-full min-w-0 rounded-lg border border-edge bg-raised px-3 text-base text-ink placeholder-muted/70 transition-colors outline-none focus:border-ink sm:text-[0.9375rem]";

export function Field({ label, hint, className = "", ...rest }) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1.5 block text-sm text-muted">{label}</span>
      <input className={fieldClass} {...rest} />
      {hint && <span className="mt-1.5 block text-[0.8125rem] text-muted">{hint}</span>}
    </label>
  );
}

export function Select({ label, className = "", children, ...rest }) {
  return (
    <label className={`block ${className}`}>
      {label && <span className="mb-1.5 block text-sm text-muted">{label}</span>}
      <span className="relative block">
        <select className={`${fieldClass} appearance-none pr-9`} {...rest}>
          {children}
        </select>
        <svg
          viewBox="0 0 12 12"
          className="pointer-events-none absolute right-3.5 top-1/2 h-3 w-3 -translate-y-1/2 text-muted"
          aria-hidden="true"
        >
          <path d="m2 4 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </span>
    </label>
  );
}

/** A choice between a few short options, such as kg or lb. */
export function Segmented({ label, options, value, onChange, disabled }) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-lg bg-raised p-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          disabled={disabled}
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className={`h-8 rounded-md px-3 text-sm transition-colors ${
            option.value === value ? "bg-edge text-ink" : "text-muted hover:text-ink"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** A titled section with a rule under the title, as on the Today screen. */
export function Section({ title, aside, children, className = "" }) {
  return (
    <section className={className}>
      <div className="flex min-h-9 items-baseline justify-between gap-4 border-b border-rule pb-2.5">
        <h2 className="text-sm text-muted">{title}</h2>
        {aside && <div className="text-sm text-muted">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

export function PageTitle({ children, note }) {
  return (
    <div className="mb-10">
      <h1 className="display text-[2.5rem] sm:text-[3.5rem]">{children}</h1>
      {note && <p className="mt-3 max-w-prose text-muted">{note}</p>}
    </div>
  );
}

export function Spinner({ className = "" }) {
  return (
    <svg viewBox="0 0 24 24" className={`h-4 w-4 animate-spin ${className}`} aria-hidden="true">
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2.5" opacity=".25" />
      <path d="M21 12a9 9 0 0 0-9-9" fill="none" stroke="currentColor" strokeWidth="2.5" />
    </svg>
  );
}

/** Holds the space while something loads for the first time. */
export function Loading({ label = "Loading", className = "h-40" }) {
  return (
    <div className={`flex items-center gap-3 text-sm text-muted ${className}`} role="status">
      <Spinner />
      {label}
    </div>
  );
}

/** Something failed. Says what, and offers the way out. */
export function Problem({ error, onRetry, className = "py-5" }) {
  return (
    <div className={`flex flex-wrap items-center gap-x-4 gap-y-2 text-sm ${className}`} role="alert">
      <span className="text-alert">{error?.message ?? String(error)}</span>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

/**
 * A pop-up form. The native <dialog> element does the hard parts: it traps
 * focus, closes on Escape, and makes the page behind it inert.
 */
export function Dialog({ title, onClose, children }) {
  const ref = useRef(null);

  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-label={title}
      // Escape fires "cancel". Stop the browser closing it by itself, so
      // React stays the one deciding whether the dialog exists.
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      // A click on the backdrop lands on the dialog element itself; a click
      // inside lands on the form.
      onClick={(event) => event.target === ref.current && onClose()}
      className="w-[min(30rem,calc(100vw-1.5rem))] rounded-2xl border border-rule bg-ground p-0 text-ink"
    >
      <div className="p-5 sm:p-6">
        <div className="mb-5 flex items-center justify-between gap-4">
          <h2 className="text-lg">{title}</h2>
          <TextButton onClick={onClose} className="text-sm">
            Close
          </TextButton>
        </div>
        {children}
      </div>
    </dialog>
  );
}
