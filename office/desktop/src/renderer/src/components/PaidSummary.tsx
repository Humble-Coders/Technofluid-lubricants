import clsx from "clsx";
import { formatINR } from "@technofluid/core";

/**
 * Total · Paid · Still to pay (or "Fully paid"), as three figures — the amount still owed is the
 * big one. Used under a sale invoice's and a purchase bill's payments.
 */
export function PaidSummary({ totalPaise, paidPaise, duePaise, dueLabel }: { totalPaise: number; paidPaise: number; duePaise: number; dueLabel: string }) {
  const settled = duePaise <= 0;
  return (
    <div className="mt-3 grid grid-cols-3 gap-px overflow-hidden rounded-control border border-line bg-line">
      <Figure label="Total" value={formatINR(totalPaise)} />
      <Figure label="Paid" value={formatINR(paidPaise)} />
      <div className={clsx("px-4 py-3", settled ? "bg-success-soft" : "bg-warning-soft")}>
        <p className={clsx("text-caption font-medium", settled ? "text-success" : "text-warning")}>{settled ? "Fully paid" : dueLabel}</p>
        <p className={clsx("num text-page font-semibold", settled ? "text-success" : "text-warning")}>{settled ? "✓" : formatINR(duePaise)}</p>
      </div>
    </div>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-surface px-4 py-3">
      <p className="text-caption text-ink-subtle">{label}</p>
      <p className="num text-title font-medium text-ink">{value}</p>
    </div>
  );
}
