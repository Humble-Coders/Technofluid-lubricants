import clsx from "clsx";
import { Check, X } from "lucide-react";
import { useState } from "react";
import { Button, FormError } from "@/components/ui";
import { markReceived, setOrderStatus, type WebsiteOrder } from "@/services/orderService";
import { orderProgress, type OrderStep } from "./stepsModel";

/**
 * The order's steps at a glance (Placed → Accepted → Made & ready → Dispatched → Invoiced →
 * Delivered), then what to do now and who does it, each with its button. Steps can overlap, so a
 * step can be partly done (part of the order sent while the rest is still being made).
 */
export function OrderSteps({ order, canChange }: { order: WebsiteOrder; /** Office: accept, deliver. */ canChange: boolean }) {
  const p = orderProgress(order);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const quick = async (key: string, status: "accepted" | "delivered") => {
    setBusy(key);
    setError(null);
    try {
      if (status === "delivered") {
        // Each newer dispatch is marked received (points, and the distributor is told); older
        // ones (no dispatch record) close with the status, as before.
        for (const d of order.dispatches) if (d.shipmentNo && !d.received) await markReceived(d.id);
        if (order.dispatches.some((d) => !d.shipmentNo)) await setOrderStatus(order.id, status, "");
      } else {
        await setOrderStatus(order.id, status, "");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  // Only the order-level actions stay here (Sharnya, 29 Dec 2026: one place, few words). Packs
  // are marked ready, sent and invoiced in the Packs and Dispatches parts below.
  const accept = canChange && p.todos.some((t) => t.action === "accept");
  const deliver = canChange && p.todos.some((t) => t.action === "deliver");

  return (
    <div className="space-y-3">
      <ol className="grid grid-cols-6 gap-1" aria-label="Order steps">
        {p.steps.map((s, i) => (
          <Step key={s.key} step={s} first={i === 0} />
        ))}
      </ol>

      {order.status === "delivered" ? (
        <p className="flex items-center gap-2 rounded-sheet bg-success-soft px-4 py-2.5 text-body font-medium text-success">
          <Check className="size-4" aria-hidden /> Received
        </p>
      ) : accept || deliver ? (
        <div className="flex items-center gap-3 rounded-sheet border border-accent bg-accent-50 px-4 py-2.5">
          <span className="min-w-0 flex-1 font-medium text-ink">{accept ? "New order" : "All sent and invoiced"}</span>
          <Button variant="primary" loading={busy !== null} onClick={() => void quick("next", accept ? "accepted" : "delivered")}>
            {accept ? "Accept order" : "Mark received"}
          </Button>
        </div>
      ) : null}
      {error ? <FormError>{error}</FormError> : null}
    </div>
  );
}

function Step({ step, first }: { step: OrderStep; first: boolean }) {
  const s = step.state;
  return (
    <li className="relative flex min-w-0 flex-col items-center text-center">
      {/* The line joining this step to the one before. */}
      {first ? null : <span aria-hidden className={clsx("absolute top-4 right-1/2 h-0.5 w-full -translate-y-1/2", s === "done" || s === "partly" ? "bg-success-fill" : "bg-line")} />}
      <span
        className={clsx(
          "relative z-10 flex size-8 items-center justify-center rounded-full border-2 text-caption font-semibold",
          s === "done" && "border-success-fill bg-success-fill text-white",
          s === "partly" && "border-warning-fill bg-warning-soft text-warning",
          s === "current" && "border-accent bg-accent-50 text-accent",
          s === "todo" && "border-line bg-surface text-ink-faint",
          s === "skipped" && "border-line bg-surface-alt text-ink-faint",
        )}
        aria-label={`${step.label}: ${s === "done" ? "done" : s === "partly" ? "partly done" : s === "current" ? "next" : s === "skipped" ? "not done (cancelled)" : "to come"}`}
      >
        {s === "done" ? <Check className="size-4" /> : s === "skipped" ? <X className="size-4" /> : s === "partly" ? "½" : null}
      </span>
      <span className={clsx("mt-1.5 text-label font-medium", s === "todo" || s === "skipped" ? "text-ink-subtle" : "text-ink")}>{step.label}</span>
      {step.detail ? <span className="text-caption leading-tight text-ink-subtle">{step.detail}</span> : null}
    </li>
  );
}

/** Six small segments for the orders list: done, partly, still to come. */
export function StepBar({ order }: { order: WebsiteOrder }) {
  const p = orderProgress(order);
  return (
    <span className="mt-1 flex gap-0.5" aria-label={`${p.doneCount} of 6 steps done`} title={p.steps.map((s) => `${s.label}: ${s.state === "done" ? "done" : s.state === "partly" ? "partly" : s.state === "current" ? "next" : "to come"}`).join(" · ")}>
      {p.steps.map((s) => (
        <span key={s.key} className={clsx("h-1 w-3 rounded-full", s.state === "done" ? "bg-success-fill" : s.state === "partly" ? "bg-warning-fill" : s.state === "current" ? "bg-accent" : "bg-line")} />
      ))}
    </span>
  );
}
