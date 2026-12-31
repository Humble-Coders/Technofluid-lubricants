import clsx from "clsx";
import type { ReactNode } from "react";

export interface ListButtonOption<T extends string> {
  key: T;
  label: string;
  icon: ReactNode;
  /** The line under the label, e.g. "5 dealers". */
  detail: string;
  /** An orange count that needs attention (e.g. waiting for approval). Hidden at 0. */
  alert?: { count: number; label: string };
}

/**
 * A screen's lists as large buttons (Distributors & dealers, Orders & production): icon, name,
 * a short line under it, and an orange count when something needs attention. The selected one
 * is filled, so it's always clear which list is shown. ← / → move between them.
 */
export function ListButtons<T extends string>({ value, onChange, options, label }: { value: T; onChange: (t: T) => void; options: ListButtonOption<T>[]; label?: string }) {
  const move = (step: number) => {
    const i = options.findIndex((o) => o.key === value);
    const next = options[(i + step + options.length) % options.length];
    if (next) onChange(next.key);
  };
  return (
    <div
      role="tablist"
      aria-label={label}
      className={clsx("grid gap-3", options.length === 2 ? "grid-cols-2" : options.length === 4 ? "grid-cols-4" : "grid-cols-3")}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") move(1);
        else if (e.key === "ArrowLeft") move(-1);
      }}
    >
      {options.map((o) => {
        const on = o.key === value;
        return (
          <button
            key={o.key}
            type="button"
            role="tab"
            aria-selected={on}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(o.key)}
            className={clsx(
              "flex items-center gap-3 rounded-sheet border px-4 py-3 text-left transition-colors",
              on ? "border-accent bg-accent text-white shadow-control" : "border-line bg-surface text-ink hover:border-line-strong hover:bg-hover",
            )}
          >
            <span className={clsx("flex size-9 shrink-0 items-center justify-center rounded-control [&_svg]:size-5", on ? "bg-white/15" : "bg-surface-alt text-ink-muted")}>{o.icon}</span>
            {/* The alert sits beside the name, so the detail line keeps the full width. */}
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="text-title font-semibold">{o.label}</span>
                {o.alert && o.alert.count > 0 ? (
                  <span className={clsx("num shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-caption font-semibold", on ? "bg-white text-accent" : "bg-warning-soft text-warning")}>
                    {o.alert.count} {o.alert.label}
                  </span>
                ) : null}
              </span>
              <span className={clsx("block text-label leading-snug", on ? "text-white/80" : "text-ink-muted")}>{o.detail}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
