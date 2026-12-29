import clsx from "clsx";
import { Check, Factory, Building2, X } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { Badge, Button, FormError } from "@/components/ui";
import { setOrderStatus, type WebsiteOrder } from "@/services/orderService";
import { DOER_LABEL, orderProgress, type OrderStep, type OrderTodo } from "./stepsModel";

/**
 * The order's steps at a glance (Placed → Accepted → Made & ready → Dispatched → Invoiced →
 * Delivered), then what to do now and who does it, each with its button. Steps can overlap, so a
 * step can be partly done (part of the order sent while the rest is still being made).
 */
export function OrderSteps({
  order,
  canChange,
  canMarkReady,
  canInvoice,
  onGoTo,
}: {
  order: WebsiteOrder;
  /** Office: accept, dispatch, deliver. */
  canChange: boolean;
  /** Factory or office: mark packs ready. */
  canMarkReady: boolean;
  canInvoice: boolean;
  /** Scrolls to a part of the panel. */
  onGoTo: (part: "ready" | "status") => void;
}) {
  const p = orderProgress(order);
  const navigate = useNavigate();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const quick = async (key: string, status: "accepted" | "delivered") => {
    setBusy(key);
    setError(null);
    try {
      await setOrderStatus(order.id, status, "");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const canDo = (t: OrderTodo) => (t.doer === "factory" ? canMarkReady : t.action === "invoice" ? canInvoice : canChange);
  const button = (t: OrderTodo, i: number) => {
    if (!canDo(t)) return <span className="text-caption text-ink-subtle">Waiting for the {t.doer === "factory" ? "factory" : "office"}</span>;
    switch (t.action) {
      case "accept":
        return (
          <Button size="sm" variant="primary" loading={busy === `t${i}`} onClick={() => void quick(`t${i}`, "accepted")}>
            Accept order
          </Button>
        );
      case "markReady":
        return (
          <Button size="sm" onClick={() => onGoTo("ready")}>
            Mark ready
          </Button>
        );
      case "dispatch":
        return (
          <Button size="sm" variant="primary" onClick={() => onGoTo("ready")}>
            Make dispatch
          </Button>
        );
      case "invoice":
        return (
          <Button size="sm" variant="primary" onClick={() => navigate(`/sales/new?order=${encodeURIComponent(order.id)}&dispatch=${encodeURIComponent(t.dispatchId ?? "")}`)}>
            Make invoice
          </Button>
        );
      case "deliver":
        return (
          <Button size="sm" variant="primary" loading={busy === `t${i}`} onClick={() => void quick(`t${i}`, "delivered")}>
            Mark delivered
          </Button>
        );
    }
  };

  return (
    <div className="space-y-4">
      <ol className="grid grid-cols-6 gap-1" aria-label="Order steps">
        {p.steps.map((s, i) => (
          <Step key={s.key} step={s} first={i === 0} />
        ))}
      </ol>

      {order.status === "cancelled" ? null : p.todos.length === 0 && order.status === "delivered" ? (
        <div className="flex items-center gap-2 rounded-sheet border border-success-soft bg-success-soft px-4 py-3 text-body text-success">
          <Check className="size-4" aria-hidden /> Delivered. Nothing left to do on this order.
        </div>
      ) : p.todos.length ? (
        <div className="rounded-sheet border border-line">
          <p className="border-b border-line-row px-4 py-2.5 text-title font-semibold text-ink">To do now</p>
          <ul className="divide-y divide-line-row">
            {p.todos.map((t, i) => (
              <li key={`${t.action}-${t.dispatchId ?? i}`} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <span className={clsx("flex size-8 shrink-0 items-center justify-center rounded-full", t.doer === "factory" ? "bg-warning-soft text-warning" : "bg-info-soft text-info")} aria-hidden>
                  {t.doer === "factory" ? <Factory className="size-4" /> : <Building2 className="size-4" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-ink">{t.title}</span>
                  <span className="block text-label text-ink-muted">{t.detail}</span>
                  <Badge tone={t.doer === "factory" ? "warning" : "info"} className="mt-1">
                    {DOER_LABEL[t.doer]}
                  </Badge>
                </span>
                <span className="shrink-0">{button(t, i)}</span>
              </li>
            ))}
          </ul>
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
