import clsx from "clsx";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { Spinner } from "@/components/ui";

export type SummaryTone = "brand" | "success" | "warning" | "danger" | "info" | "neutral";

const TONE: Record<SummaryTone, { icon: string; value: string }> = {
  brand: { icon: "bg-accent-50 text-accent", value: "text-ink" },
  success: { icon: "bg-success-soft text-success", value: "text-success" },
  warning: { icon: "bg-warning-soft text-warning", value: "text-warning" },
  danger: { icon: "bg-danger-soft text-danger", value: "text-danger" },
  info: { icon: "bg-info-soft text-info", value: "text-ink" },
  neutral: { icon: "bg-surface-alt text-ink-muted", value: "text-ink" },
};

/**
 * One headline figure as a card: an icon, what it is in plain words, the big number, and one
 * short line under it. Clickable when it opens the detail behind it.
 */
export function SummaryCard({
  icon,
  label,
  value,
  sub,
  tone = "neutral",
  loading,
  onClick,
  wrap = false,
}: {
  icon: ReactNode;
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: SummaryTone;
  loading?: boolean;
  onClick?: () => void;
  /** A long value (e.g. an invoice number): smaller text that wraps instead of being cut off. */
  wrap?: boolean;
}) {
  const t = TONE[tone];
  const body = (
    <>
      <span className="flex items-center gap-2.5">
        <span className={clsx("inline-flex size-9 shrink-0 items-center justify-center rounded-full [&_svg]:size-[18px]", t.icon)} aria-hidden>
          {icon}
        </span>
        <span className="min-w-0 flex-1 text-label font-medium text-ink-muted">{label}</span>
        {onClick ? <ChevronRight className="size-4 shrink-0 text-ink-faint transition-colors group-hover:text-accent" aria-hidden /> : null}
      </span>
      <span className={clsx("num mt-3 block font-semibold tracking-[-0.015em]", wrap ? "text-[20px] leading-7 break-all" : "truncate text-[26px] leading-8", t.value)}>{loading ? <Spinner /> : value}</span>
      {sub ? <span className="mt-1 block truncate text-caption text-ink-subtle">{sub}</span> : null}
    </>
  );
  const box = "group flex min-w-0 flex-col rounded-sheet border border-line bg-surface p-4 text-left shadow-card";
  return onClick ? (
    <button type="button" onClick={onClick} className={clsx(box, "transition-colors hover:border-accent/40 hover:bg-accent-50/40")}>
      {body}
    </button>
  ) : (
    <div className={box}>{body}</div>
  );
}

/** Cards side by side: 2 across on a narrow window, up to 4 on a wide one. */
export function SummaryCards({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={clsx("grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4", className)}>{children}</div>;
}
