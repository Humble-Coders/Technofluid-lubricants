// File: frontend/lib/orderStatus.ts
// The order statuses agreed with Gaurav (26 Dec 2026), in order. One list for every screen.

export type OrderStatusKey =
  | "pending"
  | "accepted"
  | "in_production"
  | "partly_ready"
  | "ready_to_dispatch"
  | "invoice_raised"
  | "part_dispatched"
  | "dispatched"
  | "delivered"
  | "cancelled";

type BadgeTone = "pending" | "approved" | "processing" | "info" | "success" | "danger" | "secondary";

export const ORDER_STATUSES: { value: OrderStatusKey; label: string; tone: BadgeTone }[] = [
  { value: "pending", label: "Order placed", tone: "pending" },
  { value: "accepted", label: "Accepted", tone: "approved" },
  { value: "in_production", label: "In production", tone: "processing" },
  { value: "partly_ready", label: "Partly ready", tone: "processing" },
  { value: "ready_to_dispatch", label: "Ready to dispatch", tone: "info" },
  { value: "invoice_raised", label: "Invoice raised", tone: "info" },
  { value: "part_dispatched", label: "Part dispatched", tone: "info" },
  { value: "dispatched", label: "Dispatched", tone: "info" },
  { value: "delivered", label: "Delivered", tone: "success" },
  { value: "cancelled", label: "Cancelled", tone: "danger" },
];

/** Older orders used these words; show them in the new terms. */
const LEGACY: Record<string, OrderStatusKey> = { approved: "accepted", processing: "in_production", rejected: "cancelled" };

export function orderStatusKey(status: string | null | undefined): OrderStatusKey {
  const s = String(status ?? "pending");
  return (LEGACY[s] ?? (ORDER_STATUSES.some((x) => x.value === s) ? s : "pending")) as OrderStatusKey;
}

export function orderStatusLabel(status: string | null | undefined): string {
  const key = orderStatusKey(status);
  return ORDER_STATUSES.find((x) => x.value === key)!.label;
}

export function orderStatusTone(status: string | null | undefined): BadgeTone {
  const key = orderStatusKey(status);
  return ORDER_STATUSES.find((x) => x.value === key)!.tone;
}

/** How soon products are needed can change until the order is dispatched. */
export const canChangeUrgency = (status: string | null | undefined) =>
  ["pending", "accepted", "in_production", "partly_ready", "ready_to_dispatch"].includes(orderStatusKey(status));

/** Orders still being worked on (not delivered or cancelled). */
export const isOpenOrder = (status: string | null | undefined) => !["delivered", "cancelled"].includes(orderStatusKey(status));
