/**
 * Website orders, as the office app shows them (Sharnya, 29 Dec 2026: the website's Admin side
 * moves into the office app). Orders are placed on the website (placeOrder) and moved along
 * here (setOrderStatus).
 *
 * The statuses are the ones agreed with Gaurav (26 Dec 2026) — the same list as the server
 * (firebase/functions/src/orders/setOrderStatus.ts; orders.test.ts checks they agree) and the
 * website (frontend/lib/orderStatus.ts). Urgency: short stock goes to Very urgent first, then
 * Urgent, then Regular.
 * Pure — no Firebase, no UI.
 */

export const ORDER_STATUSES = [
  "pending",
  "accepted",
  "in_production",
  "partly_ready",
  "ready_to_dispatch",
  "invoice_raised",
  "part_dispatched",
  "dispatched",
  "delivered",
  "cancelled",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export type OrderTone = "neutral" | "success" | "warning" | "danger" | "info" | "brand";

export const ORDER_STATUS_INFO: Record<OrderStatus, { label: string; tone: OrderTone }> = {
  pending: { label: "Order placed", tone: "warning" },
  accepted: { label: "Accepted", tone: "brand" },
  in_production: { label: "In production", tone: "brand" },
  partly_ready: { label: "Partly ready", tone: "brand" },
  ready_to_dispatch: { label: "Ready to dispatch", tone: "info" },
  invoice_raised: { label: "Invoice raised", tone: "info" },
  part_dispatched: { label: "Part dispatched", tone: "info" },
  dispatched: { label: "Dispatched", tone: "success" },
  delivered: { label: "Delivered", tone: "success" },
  cancelled: { label: "Cancelled", tone: "danger" },
};

/** Older orders used these words; read them in the new terms. */
const LEGACY_STATUS: Record<string, OrderStatus> = { approved: "accepted", processing: "in_production", rejected: "cancelled" };

export function orderStatusOf(raw: unknown): OrderStatus {
  const s = typeof raw === "string" ? raw : "pending";
  const legacy = LEGACY_STATUS[s];
  if (legacy) return legacy;
  return (ORDER_STATUSES as readonly string[]).includes(s) ? (s as OrderStatus) : "pending";
}

/** Delivered or cancelled: closed. Only an Admin can open it again. */
export const isClosedOrder = (s: OrderStatus): boolean => s === "delivered" || s === "cancelled";

/** How soon products are needed can change until the order is dispatched. */
export const canChangeOrderUrgency = (s: OrderStatus): boolean =>
  s === "pending" || s === "accepted" || s === "in_production" || s === "partly_ready" || s === "ready_to_dispatch";

/** The usual next step from each status, offered first on the order screen. */
export const NEXT_ORDER_STATUS: Partial<Record<OrderStatus, OrderStatus>> = {
  pending: "accepted",
  accepted: "in_production",
  in_production: "ready_to_dispatch",
  partly_ready: "ready_to_dispatch",
  ready_to_dispatch: "invoice_raised",
  invoice_raised: "dispatched",
  part_dispatched: "dispatched",
  dispatched: "delivered",
};

export const URGENCIES = ["very_urgent", "urgent", "regular"] as const;
export type Urgency = (typeof URGENCIES)[number];

export const URGENCY_INFO: Record<Urgency, { label: string; hint: string; tone: OrderTone }> = {
  very_urgent: { label: "Very urgent", hint: "as soon as possible", tone: "danger" },
  urgent: { label: "Urgent", hint: "1-2 days", tone: "warning" },
  regular: { label: "Regular", hint: "7-8 days", tone: "neutral" },
};

export const urgencyOf = (u: unknown): Urgency => (u === "very_urgent" || u === "urgent" ? u : "regular");

const URGENCY_RANK: Record<Urgency, number> = { very_urgent: 0, urgent: 1, regular: 2 };

/** The most urgent of a list (Regular when empty). */
export function mostUrgent(list: readonly Urgency[]): Urgency {
  return list.reduce<Urgency>((best, u) => (URGENCY_RANK[u] < URGENCY_RANK[best] ? u : best), "regular");
}

/**
 * The order to work in: open orders before closed ones, then the most urgent, then the oldest
 * (first come, first served). Closed orders newest first.
 */
export function compareOrders(
  a: { status: OrderStatus; urgency: Urgency; placedAtMs: number },
  b: { status: OrderStatus; urgency: Urgency; placedAtMs: number },
): number {
  const ca = isClosedOrder(a.status) ? 1 : 0;
  const cb = isClosedOrder(b.status) ? 1 : 0;
  if (ca !== cb) return ca - cb;
  if (ca === 1) return b.placedAtMs - a.placedAtMs;
  const u = URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency];
  if (u !== 0) return u;
  return a.placedAtMs - b.placedAtMs;
}
