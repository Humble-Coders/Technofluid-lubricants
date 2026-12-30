import { collection, doc, limit, onSnapshot, orderBy, query, serverTimestamp, updateDoc, where, type DocumentData, type Unsubscribe } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { mostUrgent, orderStatusOf, urgencyOf, type OrderStatus, type Urgency } from "@technofluid/core";
import { db, functions } from "@/lib/firebase";
import { friendlyError } from "./callErrors";

/**
 * Website orders in the office app (Sharnya, 29 Dec 2026: the website's Admin side moves here).
 * Placed on the website by distributors and salespeople (placeOrder); read here directly
 * (rules: "See website orders" or "Change website orders"). The status changes only through
 * setOrderStatus; how soon each product is needed is the one thing written directly (rules
 * allow only that map, until dispatch).
 */

export interface OrderLine {
  sku: string;
  productName: string;
  packLabel: string;
  packs: number;
  /** The product's stock pool, and one pack's content in milli base units (for stock checks). */
  productKey: string | null;
  packQtyMilli: number;
  baseUnit: string;
  /** The price when ordered (invoices use it): basis, list price, one pack. */
  pricePer: string;
  listPricePaise: number;
  packPricePaise: number;
  lineTotalPaise: number;
  /** Packs marked ready so far, and packs sent in dispatches (both totals, ≤ packs). */
  readyPacks: number;
  sentPacks: number;
  /** What was asked when ordering. */
  askedUrgency: Urgency;
  /** How soon it is needed now. */
  urgency: Urgency;
}

export interface OrderHistoryEntry {
  from: OrderStatus;
  to: OrderStatus;
  by: string;
  at: Date | null;
  note: string | null;
}

/** One change of packs ready (who, when, per product: before → now, out of how many). */
export interface ReadyLogEntry {
  by: string;
  at: Date | null;
  changes: { sku: string; productName: string; packLabel: string; from: number; to: number; of: number }[];
}

export interface OrderDispatch {
  id: string;
  no: number;
  lines: { sku: string; productName: string; packLabel: string; packs: number }[];
  by: string;
  at: Date | null;
  note: string | null;
  /** Its invoice, once made. */
  invoice: { saleId: string; invoiceNo: string } | null;
  /** The stock left when it was dispatched (30 Dec 2026); older dispatches leave with the invoice. */
  stockOut: boolean;
  /** The dispatch record (one truck, maybe several orders), and its number (#12). */
  shipmentNo: number | null;
  /** When the distributor got it (or the office marked it for them). */
  received: { by: string; onBehalf: boolean } | null;
}

export interface WebsiteOrder {
  id: string;
  distributorId: string;
  distributorName: string;
  /** Who pressed "Place order" and as what. */
  placedBy: { name: string; role: string } | null;
  /** Older orders (before 26 Dec 2026) have no lines, only this text. */
  itemsSummary: string;
  lines: OrderLine[];
  totalQty: number;
  subtotalPaise: number;
  discountPaise: number;
  totalPaise: number;
  fromDealerLists: { id: string; dealerName: string }[];
  dispatches: OrderDispatch[];
  readyLog: ReadyLogEntry[];
  status: OrderStatus;
  urgency: Urgency;
  cancelReason: string | null;
  history: OrderHistoryEntry[];
  /** Deleted by whoever placed it before it was accepted (kept, cancelled; 29 Dec 2026). */
  deletedBy: string | null;
  /** The placer's changes before it was accepted: who, when, and the products after. */
  changes: { by: string; at: Date | null; after: string }[];
  statusUpdatedBy: string | null;
  statusUpdatedAt: Date | null;
  urgencyUpdatedBy: string | null;
  placedAt: Date | null;
}

const date = (x: unknown): Date | null =>
  x && typeof (x as { toDate?: () => Date }).toDate === "function" ? (x as { toDate: () => Date }).toDate() : null;
const list = (x: unknown): Record<string, unknown>[] =>
  Array.isArray(x) ? x.filter((v): v is Record<string, unknown> => typeof v === "object" && v !== null) : [];
const int = (x: unknown): number => (typeof x === "number" && Number.isFinite(x) ? Math.round(x) : 0);
const nameOf = (x: unknown): string | null =>
  x && typeof (x as { name?: unknown }).name === "string" ? (x as { name: string }).name : null;

export function toOrder(id: string, d: DocumentData): WebsiteOrder {
  const now = (d.urgencyBySku ?? {}) as Record<string, unknown>;
  // Marked Ready to dispatch before packs were counted (29 Dec 2026): every pack ready.
  const allReady = d.readyBySku === undefined && (d.status === "ready_to_dispatch" || d.status === "invoice_raised");
  const readyBy = (d.readyBySku ?? {}) as Record<string, unknown>;
  const sentBy = (d.dispatchedBySku ?? {}) as Record<string, unknown>;
  const lines: OrderLine[] = list(d.lines).map((l) => {
    const sku = String(l.sku ?? "");
    const askedUrgency = urgencyOf(l.urgency);
    return {
      sku,
      productName: String(l.productName ?? sku),
      packLabel: String(l.packLabel ?? ""),
      packs: int(l.packs),
      productKey: typeof l.productKey === "string" && l.productKey ? l.productKey : null,
      packQtyMilli: int(l.packQtyMilli),
      baseUnit: String(l.baseUnit ?? "L"),
      pricePer: String(l.pricePer ?? "per pack"),
      listPricePaise: typeof l.listPricePaise === "number" ? int(l.listPricePaise) : int(l.packPricePaise),
      packPricePaise: int(l.packPricePaise),
      lineTotalPaise: int(l.lineTotalPaise),
      // Sent packs were ready, whatever an older record says.
      readyPacks: allReady ? int(l.packs) : Math.min(Math.max(int(readyBy[sku]), int(sentBy[sku])), int(l.packs)),
      sentPacks: Math.min(int(sentBy[sku]), int(l.packs)),
      askedUrgency,
      urgency: sku in now ? urgencyOf(now[sku]) : askedUrgency,
    };
  });
  // Older orders kept rupees.
  const totalPaise = typeof d.totalPaise === "number" ? int(d.totalPaise) : Math.round(Number(d.totalAmount ?? 0) * 100);
  const placedBy = d.placedBy && typeof d.placedBy === "object" ? { name: nameOf(d.placedBy) ?? "", role: String(d.placedBy.role ?? "") } : null;
  return {
    id,
    distributorId: String(d.distributorId ?? ""),
    distributorName: String(d.distributorName ?? "") || "Unknown distributor",
    placedBy,
    itemsSummary: String(d.itemsSummary ?? ""),
    lines,
    totalQty: lines.length ? lines.reduce((s, l) => s + l.packs, 0) : int(d.totalQty),
    subtotalPaise: typeof d.subtotalPaise === "number" ? int(d.subtotalPaise) : totalPaise,
    discountPaise: typeof d.discountPaise === "number" ? int(d.discountPaise) : Math.round(Number(d.discount ?? 0) * 100),
    totalPaise,
    fromDealerLists: list(d.fromDealerOrders).map((x) => ({ id: String(x.id ?? ""), dealerName: String(x.dealerName ?? "") })),
    readyLog: list(d.readyLog).map((r) => ({
      by: nameOf(r.by) ?? "Someone",
      at: date(r.at),
      changes: list(r.changes).map((c) => ({ sku: String(c.sku ?? ""), productName: String(c.productName ?? ""), packLabel: String(c.packLabel ?? ""), from: int(c.from), to: int(c.to), of: int(c.of) })),
    })),
    dispatches: list(d.dispatches)
      .map((x) => ({
        id: String(x.id ?? ""),
        no: int(x.no),
        lines: list(x.lines).map((l) => ({ sku: String(l.sku ?? ""), productName: String(l.productName ?? ""), packLabel: String(l.packLabel ?? ""), packs: int(l.packs) })),
        by: nameOf(x.by) ?? "Someone",
        at: date(x.at),
        note: typeof x.note === "string" && x.note ? x.note : null,
        invoice:
          x.invoice && typeof x.invoice === "object" && typeof (x.invoice as Record<string, unknown>).saleId === "string"
            ? { saleId: String((x.invoice as Record<string, unknown>).saleId), invoiceNo: String((x.invoice as Record<string, unknown>).invoiceNo ?? "") }
            : null,
        stockOut: x.stockOut === true,
        shipmentNo: typeof x.shipmentNo === "number" ? x.shipmentNo : null,
        received: x.received && typeof x.received === "object" ? { by: nameOf((x.received as Record<string, unknown>).by) ?? "Someone", onBehalf: (x.received as Record<string, unknown>).onBehalf === true } : null,
      }))
      .sort((a, b) => a.no - b.no),
    status: orderStatusOf(d.status),
    urgency: mostUrgent(lines.map((l) => l.urgency)),
    cancelReason: typeof d.cancelReason === "string" ? d.cancelReason : null,
    history: list(d.statusHistory)
      .map((h) => ({
        from: orderStatusOf(h.from),
        to: orderStatusOf(h.to),
        by: nameOf(h.by) ?? "Someone",
        at: date(h.at),
        note: typeof h.note === "string" && h.note ? h.note : null,
      }))
      .sort((a, b) => (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0)),
    deletedBy: d.deleted === true ? (nameOf(d.deletedBy) ?? "whoever placed it") : null,
    changes: list(d.changeLog)
      .filter((c) => c.action === "changed")
      .map((c) => ({ by: nameOf(c.by) ?? "Someone", at: date(c.at), after: typeof c.after === "string" ? c.after : "" })),
    statusUpdatedBy: nameOf(d.statusUpdatedBy),
    statusUpdatedAt: date(d.statusUpdatedAt),
    urgencyUpdatedBy: nameOf(d.urgencyUpdatedBy),
    placedAt: date(d.createdAt),
  };
}

/** How many of the newest orders the screen keeps live. */
export const ORDERS_SHOWN = 500;

/** One order, live (null when it doesn't exist). */
export function watchOrder(orderId: string, onChange: (order: WebsiteOrder | null) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    doc(db, "orders", orderId),
    (snap) => {
      const d = snap.data({ serverTimestamps: "estimate" });
      // A deleted order still opens (marked deleted): the office keeps the record.
      onChange(snap.exists() && d ? toOrder(snap.id, d) : null);
    },
    onError,
  );
}

/** One distributor's orders still being worked on (New sale → From an order), oldest first. */
export function watchDistributorOpenOrders(distributorId: string, onChange: (orders: WebsiteOrder[]) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, "orders"), where("distributorId", "==", distributorId)),
    (snap) =>
      onChange(
        snap.docs
          .map((d) => ({ id: d.id, data: d.data({ serverTimestamps: "estimate" }) }))
          .filter((x) => x.data.deleted !== true)
          .map((x) => toOrder(x.id, x.data))
          .filter((o) => ["accepted", "in_production", "partly_ready", "ready_to_dispatch", "invoice_raised", "part_dispatched"].includes(o.status) && o.lines.some((l) => l.packs > l.sentPacks))
          .sort((a, b) => (a.placedAt?.getTime() ?? 0) - (b.placedAt?.getTime() ?? 0)),
      ),
    onError,
  );
}

/** Orders waiting to be accepted by the office (for Approvals). */
export function watchPendingOrders(onChange: (orders: WebsiteOrder[]) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, "orders"), where("status", "==", "pending")),
    (snap) =>
      onChange(
        snap.docs
          .map((d) => ({ id: d.id, data: d.data({ serverTimestamps: "estimate" }) }))
          .filter((x) => x.data.deleted !== true)
          .map((x) => toOrder(x.id, x.data))
          .sort((a, b) => (a.placedAt?.getTime() ?? 0) - (b.placedAt?.getTime() ?? 0)),
      ),
    onError,
  );
}

/** The newest orders, live. Ones deleted before acceptance are kept, marked (status Cancelled). */
export function watchOrders(onChange: (orders: WebsiteOrder[]) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, "orders"), orderBy("createdAt", "desc"), limit(ORDERS_SHOWN)),
    (snap) =>
      onChange(
        snap.docs
          .map((d) => ({ id: d.id, data: d.data({ serverTimestamps: "estimate" }) }))
          .map((x) => toOrder(x.id, x.data)),
      ),
    onError,
  );
}

/** Moves an order along (or cancels it: a reason is needed). The server checks the right again. */
export async function setOrderStatus(orderId: string, status: OrderStatus, note: string): Promise<{ status: OrderStatus; unchanged: boolean }> {
  try {
    const trimmed = note.trim();
    return (await httpsCallable<{ orderId: string; status: OrderStatus; note?: string }, { status: OrderStatus; unchanged: boolean }>(functions, "setOrderStatus")({ orderId, status, ...(trimmed ? { note: trimmed } : {}) })).data;
  } catch (error) {
    throw new Error(await friendlyError(error));
  }
}

/** Changes how soon each product is needed (until dispatch). */
export async function setOrderUrgency(order: WebsiteOrder, urgencyBySku: Record<string, Urgency>, by: { uid: string; name: string }): Promise<void> {
  try {
    await updateDoc(doc(db, "orders", order.id), {
      urgencyBySku,
      urgencyUpdatedAt: serverTimestamp(),
      urgencyUpdatedBy: { uid: by.uid, name: by.name },
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    throw new Error(await friendlyError(error));
  }
}

async function call<Req, Res>(name: string, data: Req): Promise<Res> {
  try {
    return (await httpsCallable<Req, Res>(functions, name)(data)).data;
  } catch (error) {
    throw new Error(await friendlyError(error));
  }
}

/** How many packs of each product are ready in total (factory or office). */
export function markOrderReady(orderId: string, ready: Record<string, number>): Promise<{ status: OrderStatus }> {
  return call("markOrderReady", { orderId, ready });
}

export const newDispatchRequestId = () => `dsp_${crypto.randomUUID().replace(/-/g, "")}`;

/** Sends ready packs now as the next numbered dispatch (office). A retry with the same id sends nothing twice. */
export function createDispatch(orderId: string, requestId: string, send: Record<string, number>, note: string): Promise<{ dispatchNo: number; status: OrderStatus; alreadyDone: boolean }> {
  const trimmed = note.trim();
  return call("createDispatch", { orderId, requestId, send, ...(trimmed ? { note: trimmed } : {}) });
}

/** Sets stock aside on several orders at once (office, 30 Dec 2026): all or nothing, checked against free stock. */
export function setAsideMany(orders: { orderId: string; ready: Record<string, number> }[]): Promise<{ results: { orderId: string; status: OrderStatus; unchanged: boolean }[] }> {
  return call("markOrderReady", { orders });
}

/** One dispatch (one truck) for one distributor, packs from one or more of their orders (30 Dec 2026). */
export function createGroupDispatch(requestId: string, orders: { orderId: string; send: Record<string, number> }[], note: string): Promise<{ shipmentId: string; shipmentNo: number; alreadyDone: boolean }> {
  const trimmed = note.trim();
  return call("createDispatch", { requestId, orders, ...(trimmed ? { note: trimmed } : {}) });
}

/** Marks a dispatch received for the distributor (30 Dec 2026): adds their points and tells them. */
export function markReceived(shipmentId: string): Promise<{ points: number; alreadyDone: boolean }> {
  return call("orderDeliveryStep", { action: "received", shipmentId });
}

/** Marks a dealer's goods sent on, for the distributor (31 Dec 2026): both are told. */
export function markSentToDealer(dealerListId: string): Promise<{ alreadyDone: boolean }> {
  return call("orderDeliveryStep", { action: "sent_to_dealer", dealerListId });
}

/** Whether each dealer list's goods were sent on (live); null = not yet. */
export function watchDealerListStates(ids: string[], onData: (m: Map<string, { onBehalf: boolean } | null>) => void): Unsubscribe {
  const state = new Map<string, { onBehalf: boolean } | null>();
  const subs = ids.slice(0, 30).map((id) =>
    onSnapshot(
      doc(db, "dealerOrders", id),
      (snap) => {
        const s = snap.data()?.sentToDealer as { onBehalf?: unknown } | undefined;
        state.set(id, s ? { onBehalf: s.onBehalf === true } : null);
        onData(new Map(state));
      },
      () => undefined,
    ),
  );
  return () => subs.forEach((u) => u());
}
