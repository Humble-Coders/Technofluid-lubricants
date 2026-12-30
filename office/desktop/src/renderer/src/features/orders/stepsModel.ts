import type { WebsiteOrder } from "@/services/orderService";

/**
 * The steps of a website order, worked out from the order itself (Sharnya, 29 Dec 2026: show each
 * step clearly). Steps can overlap — part of an order can be sent while the rest is still being
 * made — so each step is done, partly done, the current one, or still to come.
 */

export type StepState = "done" | "partly" | "current" | "todo" | "skipped";
export type StepKey = "placed" | "accepted" | "ready" | "dispatched" | "invoiced" | "delivered";

export interface OrderStep {
  key: StepKey;
  label: string;
  state: StepState;
  detail: string;
}

/** Who does a to-do: the office (Admin / Accounts) or the factory (Stock & Production). */
export type Doer = "office" | "factory";

export type TodoAction = "accept" | "markReady" | "dispatch" | "invoice" | "deliver";

export interface OrderTodo {
  action: TodoAction;
  title: string;
  detail: string;
  doer: Doer;
  /** The dispatch to invoice (action "invoice"). */
  dispatchId?: string;
}

export interface OrderProgress {
  steps: OrderStep[];
  todos: OrderTodo[];
  /** 0..6 steps done, for the small bar in the list. */
  doneCount: number;
  totalPacks: number;
  readyPacks: number;
  sentPacks: number;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function orderProgress(o: WebsiteOrder): OrderProgress {
  const cancelled = o.status === "cancelled";
  const delivered = o.status === "delivered";
  const hasLines = o.lines.length > 0;
  const total = o.lines.reduce((s, l) => s + l.packs, 0);
  const ready = o.lines.reduce((s, l) => s + Math.min(l.readyPacks, l.packs), 0);
  const sent = o.lines.reduce((s, l) => s + Math.min(l.sentPacks, l.packs), 0);
  const dispatches = o.dispatches ?? [];
  const invoiced = dispatches.filter((d) => d.invoice).length;
  const accepted = o.status !== "pending";
  // An older order without product lines: only its status tells.
  const legacyDone = (s: string[]) => s.includes(o.status);

  const allReady = hasLines ? total > 0 && ready >= total : legacyDone(["ready_to_dispatch", "invoice_raised", "part_dispatched", "dispatched", "delivered"]);
  const allSent = hasLines ? total > 0 && sent >= total : legacyDone(["dispatched", "delivered"]);
  const allInvoiced = hasLines ? allSent && dispatches.length > 0 && invoiced === dispatches.length : legacyDone(["dispatched", "delivered"]);

  const state = (done: boolean, partly: boolean): StepState => (cancelled && !done ? "skipped" : done ? "done" : partly ? "partly" : "todo");
  const steps: OrderStep[] = [
    { key: "placed", label: "Placed", state: "done", detail: o.placedAt ? o.placedAt.toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : "" },
    { key: "accepted", label: "Accepted", state: state(accepted && !cancelled ? true : accepted && o.history.some((h) => h.to === "accepted"), false), detail: accepted ? (cancelled ? "" : "By the office") : "Waiting for the office" },
    { key: "ready", label: "Made & ready", state: state(allReady, ready > 0), detail: hasLines ? `${ready} of ${plural(total, "pack")} ready` : "" },
    { key: "dispatched", label: "Dispatched", state: state(allSent, sent > 0), detail: hasLines ? (dispatches.length ? `${sent} of ${total} sent · ${plural(dispatches.length, "dispatch", "dispatches")}` : "Nothing sent yet") : "" },
    { key: "invoiced", label: "Invoiced", state: state(allInvoiced, invoiced > 0), detail: dispatches.length ? `${invoiced} of ${plural(dispatches.length, "dispatch", "dispatches")} invoiced` : "One invoice per dispatch" },
    { key: "delivered", label: "Received", state: state(delivered, false), detail: delivered ? "Done" : "" },
  ];
  // The first step not done yet is the current one.
  const firstOpen = steps.find((s) => s.state === "todo" || s.state === "partly");
  if (firstOpen && !cancelled) firstOpen.state = firstOpen.state === "todo" ? "current" : "partly";

  const todos: OrderTodo[] = [];
  if (!cancelled && !delivered) {
    if (!accepted) {
      todos.push({ action: "accept", title: "Accept the order", detail: "Check the products and accept it, or cancel it with a reason.", doer: "office" });
    } else if (hasLines) {
      if (ready < total) todos.push({ action: "markReady", title: "Make and mark packs ready", detail: `${total - ready} of ${plural(total, "pack")} not ready yet. Mark them ready as they're packed.`, doer: "factory" });
      if (ready > sent) todos.push({ action: "dispatch", title: `Send the ready packs as Dispatch ${dispatches.length + 1}`, detail: `${plural(ready - sent, "pack")} ready and not sent yet.`, doer: "office" });
      for (const d of dispatches) if (!d.invoice) todos.push({ action: "invoice", title: `Make the invoice for Dispatch ${d.no}`, detail: d.lines.map((l) => `${l.productName} ${l.packLabel} × ${l.packs}`).join(", "), doer: "office", dispatchId: d.id });
      if (allSent && allInvoiced) todos.push({ action: "deliver", title: "Mark it received", detail: "When the distributor gets the goods. They're told.", doer: "office" });
    } else if (allSent) {
      todos.push({ action: "deliver", title: "Mark it received", detail: "When the distributor gets the goods. They're told.", doer: "office" });
    }
  }

  return { steps, todos, doneCount: steps.filter((s) => s.state === "done").length, totalPacks: total, readyPacks: ready, sentPacks: sent };
}

export const DOER_LABEL: Record<Doer, string> = { office: "Office · Admin or Accounts", factory: "Factory · Stock & Production" };
