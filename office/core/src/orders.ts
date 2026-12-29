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

/* ─── Stock readiness and what to make (29 Dec 2026) ──────────────────────────────
 * Accepted orders draw on live stock (no reservation, decision #4/#5): stock goes to orders
 * already further along first (Ready to dispatch, Invoice raised), then In production, then
 * Accepted; within each, the most urgent, then the oldest. A line is ready when its product's
 * stock left over covers it in full. "Partly ready" is worked out this way, never set by hand
 * (Sharnya, 29 Dec 2026).
 */

/** Orders that still need stock for packs not yet sent: accepted, not fully dispatched. */
export const ORDER_STATUSES_NEEDING_STOCK: readonly OrderStatus[] = ["accepted", "in_production", "partly_ready", "ready_to_dispatch", "invoice_raised", "part_dispatched"];

const STOCK_TURN: Partial<Record<OrderStatus, number>> = { invoice_raised: 0, ready_to_dispatch: 1, part_dispatched: 1, partly_ready: 2, in_production: 2, accepted: 3 };

export interface StockOrderLine {
  sku: string;
  productKey: string | null;
  productName: string;
  packLabel: string;
  packs: number;
  /** One pack's content in milli base units (mL / g / milli-pieces). */
  packQtyMilli: number;
  baseUnit: string;
  urgency: Urgency;
}

export interface StockOrder {
  id: string;
  status: OrderStatus;
  urgency: Urgency;
  placedAtMs: number;
  lines: readonly StockOrderLine[];
}

export type Readiness = "ready" | "partly" | "waiting" | "unknown";

export interface ProductDemand {
  productKey: string;
  productName: string;
  baseUnit: string;
  needMilli: number;
  onHandMilli: number;
  /** What to make: need minus stock (stock below zero adds to it; never below 0). */
  shortMilli: number;
  urgency: Urgency;
  orderIds: string[];
  /** The packs asked for, by pack size. */
  packs: { packLabel: string; packs: number }[];
}

const lineKey = (orderId: string, sku: string) => `${orderId}|${sku}`;
export const readinessLineKey = lineKey;

export function stockReadiness(
  orders: readonly StockOrder[],
  onHandByProductKey: ReadonlyMap<string, number>,
): { byOrder: Map<string, Readiness>; byLine: Map<string, boolean | null>; demand: ProductDemand[] } {
  const working = orders
    .filter((o) => ORDER_STATUSES_NEEDING_STOCK.includes(o.status))
    .sort((a, b) => (STOCK_TURN[a.status] ?? 9) - (STOCK_TURN[b.status] ?? 9) || compareOrders(a, b));
  const left = new Map(onHandByProductKey);
  const byLine = new Map<string, boolean | null>();
  const byOrder = new Map<string, Readiness>();
  const demand = new Map<string, ProductDemand>();

  for (const o of working) {
    let ready = 0;
    let known = 0;
    for (const l of o.lines) {
      const need = l.packs * l.packQtyMilli;
      if (!l.productKey || need <= 0) {
        byLine.set(lineKey(o.id, l.sku), null);
        continue;
      }
      known++;
      const stock = left.get(l.productKey) ?? 0;
      const ok = stock >= need;
      if (ok) {
        left.set(l.productKey, stock - need);
        ready++;
      }
      byLine.set(lineKey(o.id, l.sku), ok);
      const d = demand.get(l.productKey) ?? {
        productKey: l.productKey,
        productName: l.productName,
        baseUnit: l.baseUnit,
        needMilli: 0,
        onHandMilli: onHandByProductKey.get(l.productKey) ?? 0,
        shortMilli: 0,
        urgency: "regular" as Urgency,
        orderIds: [],
        packs: [],
      };
      d.needMilli += need;
      d.urgency = mostUrgent([d.urgency, l.urgency]);
      if (!d.orderIds.includes(o.id)) d.orderIds.push(o.id);
      const p = d.packs.find((x) => x.packLabel === l.packLabel);
      if (p) p.packs += l.packs;
      else d.packs.push({ packLabel: l.packLabel, packs: l.packs });
      demand.set(l.productKey, d);
    }
    byOrder.set(o.id, known === 0 ? "unknown" : ready === o.lines.length ? "ready" : ready === 0 ? "waiting" : "partly");
  }

  // Need minus stock, also when stock records are below zero (Sharnya, 29 Dec 2026: what was
  // taken out beyond the records has to be made too).
  const list = [...demand.values()].map((d) => ({ ...d, shortMilli: Math.max(0, d.needMilli - d.onHandMilli) }));
  list.sort((a, b) => (b.shortMilli > 0 ? 1 : 0) - (a.shortMilli > 0 ? 1 : 0) || URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency] || a.productName.localeCompare(b.productName));
  return { byOrder, byLine, demand: list };
}
